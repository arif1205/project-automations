# fcom-triage

Automation: FluentCommunity "Community Meta" space → triage via local Claude Code → FluentBoards kanban cards with suggested fix prompts.

## What it does

1. Logs into `community.wpmanageninja.com`, pulls recent 20 posts + all their comments from the `community-meta` space (FluentCommunity REST API).
2. Runs local `claude -p` (headless, no tools) to triage every post: **bug**, **feature**, or **skip** (questions, discussions, already-solved threads — comments are read to detect "already solved").
3. Logs into `lounge.authlab.io`, creates cards on board 13 (FluentBoards REST API):
   - bug → stage matching "bug"
   - feature → stage matching "feature"
   - Card: title, urgency, summary of what the user wants / what's broken, link to the community post. Priority set from urgency.
4. For bugs AND features: runs `claude -p` **read-only** (Read/Grep/Glob only) inside the local plugin codebase (`/Volumes/Projects/authlab/wp-content/plugins/fluent-community`) to investigate, then attaches a **Suggested Fix Prompt** (bugs) or **Suggested Implementation Prompt** (features — how it fits the current architecture) as a comment on the card. Control with `FIX_PROMPT_TYPES` in `.env`.
5. Dedup: `state.json` records processed post IDs — reruns only handle new posts. Safe to run on a schedule.

## Setup

```bash
cp .env.example .env   # fill in the 4 credentials
```

No npm install needed — zero dependencies (Node >= 20, uses built-in fetch).

## Run

```bash
node index.js --dry-run   # triage only, prints planned cards, creates nothing, writes no state
node index.js             # full run
```

## Notes

- API endpoints were verified against actual plugin source (FluentCommunity on disk, FluentBoards free from wordpress.org), not guessed.
- Per-post error isolation: one failing post/card doesn't stop the run.
- A failed fix-prompt still leaves the card in place (`fixPromptAttached` missing in state.json tells you which).
- To re-process a post, delete its entry from `state.json`.
- `FIX_PROMPT_TYPES` in `.env` controls which card types get codebase-investigated prompts (default `bug,feature`; set `bug` to skip features).
- `node backfill-prompts.js` — attach prompts to already-created cards that miss them (idempotent, reads state.json).
- Hourly cron: `~/Library/LaunchAgents/com.arif.fcom-triage.plist` (launchd, logs in `logs/`).
