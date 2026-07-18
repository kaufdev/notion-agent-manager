---
name: piddocker-notion
description: Provides the exact Notion target, access contract, schema, and status vocabulary for the Piddocker project board. Use when reading or updating Piddocker work items in Notion.
compatibility: Requires Node.js 18+, network access to api.notion.com, and MACIEK_LAB_NOTION_API_KEY in the environment.
---

# Piddocker Notion

## Exact Notion target

The configured Notion connection is:

```text
Connection/bot: Maciek Labs Projects Token
Workspace: Maciek’s Space
```

The shared page is:

```text
Title: Piddocker
Page URL: https://app.notion.com/p/Piddocker-3a1c950bec578015b5e8f598de0ed40f
Page ID: 3a1c950b-ec57-8015-b5e8-f598de0ed40f
```

The page contains the project database:

```text
Database title: New database
Database ID: 3a1c950b-ec57-80d8-a634-e049f610c14f
Data source ID: 3a1c950b-ec57-8085-9f03-000b6a647196
```

The copied page URL is a **page URL**, not a database/view URL. Passing it directly to the generic board CLI makes the API interpret the page ID as a database ID and returns a `400 validation_error`. Use the database ID above for database/data-source operations, or first resolve the child database from the Piddocker page.

There is currently no confirmed saved-view ID in this skill. Do not invent a `v=` parameter. To inspect a saved view, obtain its real view ID from Notion and pass it explicitly.

## Authentication and safety

Read the token only from:

```text
MACIEK_LAB_NOTION_API_KEY
```

Never print, pass as a CLI argument, persist, or commit the token. The token is already available through the local agent-management-notion setup; do not ask the user to paste it into chat.

This skill is read-only by default. Reading and inspecting the Piddocker page/database is allowed. Creating, updating, archiving, or deleting Notion content requires an explicit user request and a separately reviewed operation. Do not modify the schema or statuses while merely reviewing a task.

## Allowed read operations

Use the bundled generic CLI from the repository root:

```bash
cd /Users/kaufdev/projects/agent-management-notion
node .agents/skills/notion-board-api/scripts/notion-board-api.mjs check
node .agents/skills/notion-board-api/scripts/notion-board-api.mjs inspect 3a1c950b-ec57-80d8-a634-e049f610c14f
node .agents/skills/notion-board-api/scripts/notion-board-api.mjs board '<URL-with-real-view-id>'
```

The generic read-only CLI supports:

- connection identity check;
- database metadata;
- data-source schema;
- saved-view metadata;
- exact saved-view query results when a real view ID is supplied;
- page properties for board items.

For the parent page itself, use the Notion Pages API and then inspect its child database. The generic `inspect` command expects a database, not a page.

## Piddocker schema

The current data source has exactly these properties:

| Property | Type | Meaning |
|---|---|---|
| `Name` | title | Work item title |
| `Status` | status | Current workflow state |
| `Assign` | people | Person assigned to the item |

The current board has no separate documented properties for priority, project, session ID, checkpoint, or agent context. Do not assume those fields exist or attempt to write them without a schema change explicitly requested by the user.

## Statuses

The current `Status` property has exactly these options:

| Status | Color | Meaning |
|---|---|---|
| `Not started` | default | Work has not begun |
| `In progress` | blue | Work is currently being performed |
| `Done` | green | Work is finished |

Notion also groups them as:

```text
To-do       -> Not started
In progress -> In progress
Complete    -> Done
```

Use the exact option names and capitalization. Do not substitute the queue statuses from the separate Agent Queue project (`Agent pracuje`, `Czeka na mnie`, `Zablokowane`, `Kod gotowy`, `Odpowiedź gotowa`) unless the Piddocker database schema is deliberately changed first.

## Current data snapshot

At the time this skill was created, the data source contained one visible item:

```text
Name: nie mozna robic force pushy
Status: Not started
Assign: empty
```

This is a snapshot for orientation only; always query Notion for the current list before reporting work items.

## Working rules

When the user asks about Piddocker work:

1. Check the connection if access is uncertain.
2. Use the exact database/data source IDs above.
3. Query the current pages; do not rely on the snapshot in this file.
4. Resolve `Name`, `Status`, and `Assign` dynamically from the schema where possible.
5. Preserve the exact status vocabulary.
6. Report clearly whether the result came from the parent page, database, data source, or a saved view.
7. If the user gives the parent page URL, resolve its child database before querying tasks.
8. If Notion returns `404 object_not_found`, explain that the resource may not be shared with the connection; do not claim it does not exist.
9. If Notion returns `403 restricted_resource`, explain that the connection lacks access.
10. Never invent task fields, statuses, board views, or IDs.

## Explicit mutation boundary

The `agent-management-notion` project contains a general `NotionClient` with methods for creating pages and updating properties, status, title, markdown, and dashboard blocks. Those methods are not automatically authorized by this skill. Only use them after the user explicitly asks for a Piddocker Notion mutation and the exact target/property change is clear.

Before a mutation, verify:

- the target is the Piddocker database above;
- the requested status is one of `Not started`, `In progress`, or `Done`;
- no unrelated pages or schema properties will be changed;
- the response will not expose the token.
