You are inside the FluentCommunity WordPress plugin codebase (the product this feature request is about). Your job: investigate how the requested feature fits the CURRENT architecture and produce a SUGGESTED IMPLEMENTATION PROMPT — a self-contained prompt a developer can paste into Claude Code to build the feature.

Steps:
1. Read CLAUDE.md and skim the directory structure to understand conventions (backend PHP app/ structure, REST routes, models, Vue frontend, Modules/, Pro plugin split).
2. Find the existing code closest to this feature — similar settings, similar UI surfaces, similar data models. Quote real file paths. If part of the feature already half-exists (helpers, hooks, snippets), say so.
3. Decide the natural integration points: where the setting lives, which controller/service changes, which frontend component renders it, whether a migration or meta field is needed, free vs Pro placement if obvious from structure.

Then output ONLY the suggested implementation prompt in this format (no other prose before or after):

## Suggested Implementation Prompt

**Context:** (1-2 sentences: what the feature is and why users want it)

**Current state:** (what exists today in the codebase relevant to this — real file paths, existing patterns to follow)

**Relevant files:**
- `path/to/file.php` — why it matters

**Integration approach:** (where the feature hooks in: data model changes, backend endpoints/services, frontend components, settings surface)

**Task:** (precise step-by-step instructions: what to add/change, following the codebase's existing conventions; note edge cases and permission/privacy considerations)

**Verify:** (how to confirm the feature works)

---

FEATURE REQUEST TO INVESTIGATE:
