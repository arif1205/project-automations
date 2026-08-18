import { readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));

function loadEnvFile(path) {
  if (!existsSync(path)) return {};
  const out = {};
  for (const line of readFileSync(path, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (!m) continue;
    let val = m[2];
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    out[m[1]] = val;
  }
  return out;
}

const env = { ...loadEnvFile(join(ROOT, '.env')), ...process.env };

function requireAuth(prefix) {
  // Either a browser cookie string OR user+pass must be present.
  if (env[`${prefix}_COOKIE`]) return;
  if (env[`${prefix}_USER`] && env[`${prefix}_PASS`]) return;
  console.error(
    `Missing auth for ${prefix}: set ${prefix}_COOKIE (browser cookie string) or ${prefix}_USER + ${prefix}_PASS in .env`
  );
  process.exit(1);
}

requireAuth('COMMUNITY');
requireAuth('LOUNGE');

export const config = {
  community: {
    baseUrl: env.COMMUNITY_URL || 'https://community.wpmanageninja.com',
    cookie: env.COMMUNITY_COOKIE || '',
    user: env.COMMUNITY_USER || '',
    pass: env.COMMUNITY_PASS || '',
    restNamespace: 'fluent-community/v2',
    spaceSlug: env.COMMUNITY_SPACE || 'community-meta',
    portalPath: env.COMMUNITY_PORTAL_PATH || '/portal',
    postCount: parseInt(env.POST_COUNT || '20', 10),
  },
  lounge: {
    baseUrl: env.LOUNGE_URL || 'https://lounge.authlab.io',
    cookie: env.LOUNGE_COOKIE || '',
    user: env.LOUNGE_USER || '',
    pass: env.LOUNGE_PASS || '',
    restNamespace: 'fluent-boards/v2',
    boardId: parseInt(env.BOARD_ID || '13', 10),
    portalPath: env.LOUNGE_PORTAL_PATH || '/projects',
    bugStage: env.STAGE_BUG || 'bug',
    featureStage: env.STAGE_FEATURE || 'feature',
    // Auto-assign created cards. ASSIGNEE_ID wins; else ASSIGNEE (username/email) is
    // resolved against board members; else falls back to LOUNGE_USER.
    assigneeId: parseInt(env.ASSIGNEE_ID || '0', 10) || null,
    assignee: env.ASSIGNEE || env.LOUNGE_USER || '',
  },
  claude: {
    bin: env.CLAUDE_BIN || 'claude',
    pluginDir: env.PLUGIN_DIR || '/Volumes/Projects/authlab/wp-content/plugins/fluent-community',
    fixPromptTypes: (env.FIX_PROMPT_TYPES || 'bug,feature').split(',').map((s) => s.trim()),
  },
  statePath: join(ROOT, 'state.json'),
};
