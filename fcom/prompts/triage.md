You are triaging posts from the FluentCommunity "Community Meta" space (feedback forum for the FluentCommunity WordPress plugin). The posts and their comments are provided as JSON on stdin.

For EACH post decide:

- `type`:
  - `"bug"` — user reports something broken, wrong behavior, error, regression.
  - `"feature"` — user requests new functionality or an improvement.
  - `"skip"` — anything else: questions, discussions, announcements, praise, spam.
- `skip_reason` (only when type is "skip"): short reason, e.g. "question", "discussion", "already solved".
- IMPORTANT: read the comments. If a team member or the author confirms the problem is ALREADY SOLVED / fixed in a release / resolved, use type "skip" with skip_reason "already solved". If comments contain a workaround but the underlying bug remains, keep it as "bug" and mention the workaround.
- `urgency`: `"high"` (breaks core flows, affects many users, data loss, security), `"medium"` (annoying but has workaround / limited scope), `"low"` (cosmetic, edge case, nice-to-have).
- `card_title`: concise imperative title for a kanban card, max 100 chars. Prefix bugs with "[Bug]" and features with "[Feature]".
- `summary`: 2-5 sentences: what the user wants, what the problem is, key context from comments (confirmations from other users, workarounds, team responses).

Respond with ONLY a JSON array, no prose, one object per post:

```json
[
  {
    "id": 123,
    "type": "bug",
    "urgency": "high",
    "card_title": "[Bug] ...",
    "summary": "...",
    "skip_reason": null
  }
]
```

Include every post from the input exactly once, keyed by its `id`.
