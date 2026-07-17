---
name: notion-board-api
description: Reads and inspects Notion databases, data sources, and saved views, then lists board tasks by the configured grouping property with exact handling for status/select boards. Use when a user shares a Notion database or board URL and asks whether access works, how the view is configured, or which tasks are in each status. This skill is generic and must not assume the Tazar schema.
compatibility: Requires Node.js 18+, network access to api.notion.com, and MACIEK_LAB_NOTION_API_KEY in the environment.
---

# Notion Board API

Use the bundled read-only CLI instead of hand-written `curl` calls. It accepts Notion URLs and normalized or compact UUIDs, discovers the database/data-source relationship, and queries saved views through the Views API.

Run commands from the repository root:

```bash
node .agents/skills/notion-board-api/scripts/notion-board-api.mjs <command> [arguments]
```

## Safety

- Read the token only from `MACIEK_LAB_NOTION_API_KEY`.
- Never print, pass as a CLI argument, persist, or commit the token.
- This skill is read-only. Do not create, update, archive, or delete Notion content.
- A view query creates only a temporary cached query; the CLI deletes it in `finally`.
- Do not use the Tazar CLI or assume Tazar property names for unrelated boards.
- If mutation is requested, ask for confirmation and implement a separately reviewed command with an explicit schema contract.

## Workflow

1. Check the connection when access is uncertain:

   ```bash
   node .agents/skills/notion-board-api/scripts/notion-board-api.mjs check
   ```

2. Inspect resources and schema from a database or board URL:

   ```bash
   node .agents/skills/notion-board-api/scripts/notion-board-api.mjs inspect '<notion-url>'
   ```

3. Read the saved view's exact membership and order, then group its tasks:

   ```bash
   node .agents/skills/notion-board-api/scripts/notion-board-api.mjs board '<notion-url>'
   ```

   The URL must contain `v=<view-id>`. A raw view ID is also accepted. Use `--limit <n>` to cap results and `--json` for structured output.

4. Report the view name, grouping property, task count, truncation if any, and tasks under each group. Status/select grouping is exact; if the CLI marks another grouping type as approximate, disclose that. Do not claim to have read the saved view by querying the data source without its view configuration.

## Interpretation rules

- In URLs like `...?p=<id>&v=<id>`, `p` identifies the database and `v` identifies the view. A board's `p` value is not necessarily a page ID.
- Prefer the view's `configuration.group_by` over guessed property names.
- Resolve title and grouping properties dynamically from the data-source schema.
- Preserve empty status/select groups when the view does not hide them.
- A Notion `404 object_not_found` commonly means the database was not shared with the connection; explain that instead of treating it as proof that the object does not exist.

For endpoint details, pagination, supported grouping values, and troubleshooting, read [references/notion-api.md](references/notion-api.md).
