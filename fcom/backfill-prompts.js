#!/usr/bin/env node
/**
 * Backfill suggested prompts onto already-created kanban cards that miss them
 * (state.json entries with a taskId but no fixPromptAttached, type in FIX_PROMPT_TYPES).
 * Refetches each post + comments from the community, investigates the codebase
 * via Claude Code (read-only), attaches the prompt as a card comment.
 *
 * Usage: node backfill-prompts.js
 */
import { readFileSync, writeFileSync, existsSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { config, ROOT } from './lib/config.js';
import { WPClient } from './lib/wp-client.js';
import { fetchComments, compactPost } from './lib/community.js';
import { addTaskComment } from './lib/boards.js';
import { runClaude } from './lib/claude.js';

const LOCK_PATH = join(ROOT, '.run.lock');

function log(msg) {
  console.log(`[${new Date().toISOString().slice(11, 19)}] ${msg}`);
}

if (existsSync(LOCK_PATH)) {
  const pid = parseInt(readFileSync(LOCK_PATH, 'utf8'), 10);
  try {
    process.kill(pid, 0);
    log(`Main run (pid ${pid}) active — try again later.`);
    process.exit(0);
  } catch {
    // stale
  }
}
writeFileSync(LOCK_PATH, String(process.pid));

const state = JSON.parse(readFileSync(config.statePath, 'utf8'));
const pending = Object.entries(state.processed).filter(
  ([, v]) => v.taskId && !v.fixPromptAttached && config.claude.fixPromptTypes.includes(v.decision)
);

try {
  if (!pending.length) {
    log('Nothing to backfill.');
    process.exit(0);
  }
  log(`${pending.length} card(s) need prompts`);

  const community = new WPClient(config.community.baseUrl, config.community.restNamespace);
  if (config.community.cookie) {
    community.setCookieString(config.community.cookie);
  } else {
    await community.login(config.community.user, config.community.pass);
  }
  await community.fetchNonce([
    config.community.portalPath,
    `${config.community.portalPath}/space/${config.community.spaceSlug}/home`,
  ]);

  const lounge = new WPClient(config.lounge.baseUrl, config.lounge.restNamespace);
  if (config.lounge.cookie) {
    lounge.setCookieString(config.lounge.cookie);
  } else {
    await lounge.login(config.lounge.user, config.lounge.pass);
  }
  await lounge.fetchNonce([config.lounge.portalPath, '/wp-admin/admin.php?page=fluent-boards']);

  const templates = {
    bug: readFileSync(join(ROOT, 'prompts', 'fixprompt.md'), 'utf8'),
    feature: readFileSync(join(ROOT, 'prompts', 'featureprompt.md'), 'utf8'),
  };
  const portalBase = `${config.community.baseUrl}${config.community.portalPath}`;

  for (const [postId, entry] of pending) {
    try {
      log(`Post #${postId} (${entry.decision}) -> task #${entry.taskId}: fetching post...`);
      const feedData = await community.rest('GET', `/feeds/${postId}/by-id`);
      const feed = feedData?.feed || feedData;
      const comments = await fetchComments(community, postId);
      const post = compactPost(feed, comments, portalBase);

      const issueText = [
        `Title: ${post.title}`,
        '',
        'Original post:',
        post.body,
        '',
        'Comments:',
        ...post.comments.map((c) => `- ${c.author}: ${c.body}`),
      ].join('\n');

      log(`  Investigating codebase (${entry.decision})...`);
      const prompt = await runClaude(templates[entry.decision] + '\n' + issueText, {
        cwd: config.claude.pluginDir,
        readOnly: true,
        bin: config.claude.bin,
      });

      await addTaskComment(lounge, config.lounge.boardId, entry.taskId, prompt);
      entry.fixPromptAttached = true;
      writeFileSync(config.statePath, JSON.stringify(state, null, 2));
      log(`  Prompt attached to task #${entry.taskId}`);
    } catch (err) {
      console.error(`  ! Post #${postId} failed: ${err.message} — continuing`);
    }
  }
  log('Backfill done.');
} finally {
  try {
    if (readFileSync(LOCK_PATH, 'utf8') === String(process.pid)) unlinkSync(LOCK_PATH);
  } catch {
    // best effort
  }
}
