#!/usr/bin/env node
/**
 * fcom-triage — FluentCommunity "Community Meta" -> FluentBoards kanban automation.
 *
 * Pipeline:
 *   1. Login to community.wpmanageninja.com, fetch recent posts + comments from the space
 *   2. Triage each post via local Claude Code headless (bug / feature / skip, urgency, summary)
 *   3. Create kanban cards on lounge.authlab.io board (bug -> Bug stage, feature -> Feature stage)
 *   4. For bugs: investigate the local plugin codebase via Claude Code (read-only)
 *      and attach a suggested fix prompt as a comment on the card
 *   5. state.json dedup — a post never becomes two cards across runs
 *
 * Usage: node index.js [--dry-run]
 */
import { readFileSync, writeFileSync, existsSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { config, ROOT } from './lib/config.js';
import { WPClient } from './lib/wp-client.js';
import { fetchRecentPosts, fetchComments, compactPost } from './lib/community.js';
import { getBoardStages, findStage, createTask, addTaskComment, getBoardUsers, findUserId, ensureAssignee } from './lib/boards.js';
import { runClaude, extractJson } from './lib/claude.js';

const DRY_RUN = process.argv.includes('--dry-run');
const FIX_PROMPT_TYPES = config.claude.fixPromptTypes;

function loadState() {
  if (!existsSync(config.statePath)) return { processed: {} };
  try {
    return JSON.parse(readFileSync(config.statePath, 'utf8'));
  } catch {
    console.error('WARNING: state.json corrupt, starting fresh (old file kept as state.json.bak)');
    writeFileSync(config.statePath + '.bak', readFileSync(config.statePath));
    return { processed: {} };
  }
}

function saveState(state) {
  writeFileSync(config.statePath, JSON.stringify(state, null, 2));
}

function log(msg) {
  console.log(`[${new Date().toISOString().slice(11, 19)}] ${msg}`);
}

const LOCK_PATH = join(ROOT, '.run.lock');

/** Skip this run if a previous one is still alive (hourly cron + long fix-prompt calls can overlap). */
function acquireLock() {
  if (existsSync(LOCK_PATH)) {
    const pid = parseInt(readFileSync(LOCK_PATH, 'utf8'), 10);
    try {
      process.kill(pid, 0); // throws if pid is dead
      log(`Another run (pid ${pid}) is still active — exiting.`);
      process.exit(0);
    } catch {
      log(`Removing stale lock from dead pid ${pid}`);
    }
  }
  writeFileSync(LOCK_PATH, String(process.pid));
}

function releaseLock() {
  try {
    if (existsSync(LOCK_PATH) && readFileSync(LOCK_PATH, 'utf8') === String(process.pid)) {
      unlinkSync(LOCK_PATH);
    }
  } catch {
    // best effort
  }
}

/** Cookie string (SSO/Google logins) wins over user+pass form login. */
async function authenticate(client, siteConfig) {
  if (siteConfig.cookie) {
    client.setCookieString(siteConfig.cookie);
    if (!client.isLoggedIn()) {
      throw new Error(
        `Cookie for ${siteConfig.baseUrl} has no wordpress_logged_in_* entry — copy the FULL cookie header from a logged-in browser tab (DevTools > Network > any request > Request Headers > cookie).`
      );
    }
    log(`Using browser cookie for ${siteConfig.baseUrl}`);
  } else {
    log(`Logging into ${siteConfig.baseUrl} ...`);
    await client.login(siteConfig.user, siteConfig.pass);
  }
}

async function main() {
  log(`fcom-triage starting${DRY_RUN ? ' (DRY RUN — no cards will be created)' : ''}`);
  const state = loadState();

  // ---- 1. Community: login + fetch ----
  const community = new WPClient(config.community.baseUrl, config.community.restNamespace);
  await authenticate(community, config.community);
  await community.fetchNonce([
    config.community.portalPath,
    `${config.community.portalPath}/space/${config.community.spaceSlug}/home`,
  ]);
  log('Community login OK');

  const feeds = await fetchRecentPosts(community, config.community.spaceSlug, config.community.postCount);
  log(`Fetched ${feeds.length} posts from space "${config.community.spaceSlug}"`);

  const newFeeds = feeds.filter((f) => !state.processed[f.id]);
  if (!newFeeds.length) {
    log('No new posts since last run. Done.');
    return;
  }
  log(`${newFeeds.length} new post(s) to triage (${feeds.length - newFeeds.length} already processed)`);

  const portalBase = `${config.community.baseUrl}${config.community.portalPath}`;
  const posts = [];
  for (const feed of newFeeds) {
    try {
      const comments = await fetchComments(community, feed.id);
      posts.push(compactPost(feed, comments, portalBase));
      log(`  · #${feed.id} "${(feed.title || '').slice(0, 60)}" (${comments.length} comments)`);
    } catch (err) {
      console.error(`  ! Failed to fetch comments for post ${feed.id}: ${err.message} — including post without comments`);
      posts.push(compactPost(feed, [], portalBase));
    }
  }

  // ---- 2. Triage via Claude Code ----
  log('Triaging posts with local Claude Code (headless)...');
  const triagePrompt = readFileSync(join(ROOT, 'prompts', 'triage.md'), 'utf8');
  const triageReply = await runClaude(triagePrompt, {
    stdinData: JSON.stringify(posts, null, 1),
    bin: config.claude.bin,
  });
  const verdicts = extractJson(triageReply);
  if (!Array.isArray(verdicts)) throw new Error('Triage reply was not a JSON array');

  const byId = new Map(posts.map((p) => [p.id, p]));
  const actionable = [];
  for (const v of verdicts) {
    const post = byId.get(v.id);
    if (!post) {
      console.error(`  ! Triage returned unknown post id ${v.id}, ignoring`);
      continue;
    }
    if (v.type === 'bug' || v.type === 'feature') {
      actionable.push({ ...v, post });
      log(`  · #${v.id} -> ${v.type.toUpperCase()} [${v.urgency}] ${v.card_title}`);
    } else {
      log(`  · #${v.id} -> skip (${v.skip_reason || 'n/a'})`);
      if (!DRY_RUN) {
        state.processed[v.id] = { decision: 'skip', reason: v.skip_reason, at: new Date().toISOString() };
        saveState(state);
      }
    }
  }

  if (!actionable.length) {
    log('Nothing actionable this run. Done.');
    return;
  }

  // ---- 3. Lounge: login + stages ----
  const lounge = new WPClient(config.lounge.baseUrl, config.lounge.restNamespace);
  await authenticate(lounge, config.lounge);
  await lounge.fetchNonce([
    config.lounge.portalPath,
    '/wp-admin/admin.php?page=fluent-boards',
  ]);
  log('Lounge login OK');

  const stages = await getBoardStages(lounge, config.lounge.boardId);
  log(`Board ${config.lounge.boardId} stages: ${stages.map((s) => s.title).join(', ')}`);
  const bugStage = findStage(stages, config.lounge.bugStage);
  const featureStage = findStage(stages, config.lounge.featureStage);
  if (!bugStage) throw new Error(`No stage matching "${config.lounge.bugStage}" on board ${config.lounge.boardId}`);
  if (!featureStage) throw new Error(`No stage matching "${config.lounge.featureStage}" on board ${config.lounge.boardId}`);
  log(`Routing: bug -> "${bugStage.title}" (#${bugStage.id}), feature -> "${featureStage.title}" (#${featureStage.id})`);

  let assigneeId = config.lounge.assigneeId;
  if (!assigneeId && config.lounge.assignee) {
    try {
      const users = await getBoardUsers(lounge, config.lounge.boardId);
      assigneeId = findUserId(users, config.lounge.assignee);
      if (!assigneeId) {
        console.error(`  ! No board member matches "${config.lounge.assignee}" — cards will be unassigned. Set ASSIGNEE_ID in .env to force.`);
      }
    } catch (err) {
      console.error(`  ! Could not fetch board users (${err.message}) — cards will be unassigned`);
    }
  }
  if (assigneeId) log(`Auto-assigning cards to user #${assigneeId}`);

  // ---- 4. Create cards (+ fix prompts for bugs) ----
  const promptTemplates = {
    bug: readFileSync(join(ROOT, 'prompts', 'fixprompt.md'), 'utf8'),
    feature: readFileSync(join(ROOT, 'prompts', 'featureprompt.md'), 'utf8'),
  };
  const results = { created: 0, failed: 0, skipped: 0 };

  for (const item of actionable) {
    const stage = item.type === 'bug' ? bugStage : featureStage;
    const description = [
      `**Type:** ${item.type} · **Urgency:** ${item.urgency}`,
      '',
      item.summary,
      '',
      `**Community post:** ${item.post.link}`,
      `**Author:** ${item.post.author} · **Posted:** ${item.post.created_at} · **Comments:** ${item.post.comments.length}`,
    ].join('\n');

    if (DRY_RUN) {
      console.log(`\n----- DRY RUN card -> stage "${stage.title}" -----`);
      console.log(`Title: ${item.card_title}`);
      console.log(description);
      results.skipped++;
      continue;
    }

    try {
      const task = await createTask(lounge, config.lounge.boardId, {
        title: item.card_title,
        description,
        stageId: stage.id,
        priority: ['high', 'medium', 'low'].includes(item.urgency) ? item.urgency : 'medium',
        assigneeId,
      });
      log(`Created task #${task.id} in "${stage.title}": ${item.card_title}`);

      if (assigneeId) {
        try {
          await ensureAssignee(lounge, config.lounge.boardId, task.id, assigneeId);
        } catch (err) {
          console.error(`  ! Could not assign task #${task.id}: ${err.message}`);
        }
      }

      state.processed[item.id] = {
        decision: item.type,
        taskId: task.id,
        at: new Date().toISOString(),
      };
      saveState(state);
      results.created++;

      if (FIX_PROMPT_TYPES.includes(item.type)) {
        log(`  Investigating codebase for ${item.type === 'bug' ? 'fix' : 'implementation'} prompt (post #${item.id})...`);
        try {
          const issueText = [
            `Title: ${item.post.title}`,
            `Triage: ${item.type}, urgency ${item.urgency}`,
            `Summary: ${item.summary}`,
            '',
            'Original post:',
            item.post.body,
            '',
            'Comments:',
            ...item.post.comments.map((c) => `- ${c.author}: ${c.body}`),
          ].join('\n');

          const fixPrompt = await runClaude(promptTemplates[item.type] + '\n' + issueText, {
            cwd: config.claude.pluginDir,
            readOnly: true,
            bin: config.claude.bin,
          });

          await addTaskComment(lounge, config.lounge.boardId, task.id, fixPrompt);
          state.processed[item.id].fixPromptAttached = true;
          saveState(state);
          log(`  Fix prompt attached to task #${task.id}`);
        } catch (err) {
          console.error(`  ! Fix prompt failed for task #${task.id}: ${err.message} (card still created)`);
        }
      }
    } catch (err) {
      console.error(`! Failed to create card for post #${item.id}: ${err.message}`);
      results.failed++;
    }
  }

  log(`Done. Created: ${results.created}, failed: ${results.failed}${DRY_RUN ? `, dry-run cards: ${results.skipped}` : ''}`);
}

acquireLock();
main()
  .catch((err) => {
    console.error(`FATAL: ${err.message}`);
    process.exitCode = 1;
  })
  .finally(releaseLock);
