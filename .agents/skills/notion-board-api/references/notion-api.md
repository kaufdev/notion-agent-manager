# Notion database and Views API reference

Read this file when debugging access, resource IDs, pagination, or grouping.

## Configuration

```text
MACIEK_LAB_NOTION_API_KEY   required bearer token
NOTION_API                  optional API base; defaults to https://api.notion.com
NOTION_VERSION              optional API version; defaults to 2026-03-11
```

The token must be supplied through the environment, never through a command argument or checked-in file.

## Resource model

A Notion board URL can identify three resources:

```text
database -> one or more data sources -> pages (tasks)
         -> saved views over a data source
```

For `https://app.notion.com/p/<database-id>?v=<view-id>`:

- `p` is the database container ID;
- `v` is the saved view ID;
- `GET /v1/databases/{id}` returns `data_sources`;
- `GET /v1/data_sources/{id}` returns the property schema;
- `GET /v1/views/{id}` returns filters, sorts, and `configuration.group_by`.

Do not call the page endpoint merely because the URL contains `/p/`; first interpret the database URL.

## Read-only endpoints

The CLI uses only:

```text
GET    /v1/users/me
GET    /v1/databases/{database_id}
GET    /v1/data_sources/{data_source_id}
GET    /v1/views/{view_id}
GET    /v1/pages/{page_id}
POST   /v1/views/{view_id}/queries
GET    /v1/views/{view_id}/queries/{query_id}
DELETE /v1/views/{view_id}/queries/{query_id}
```

A view query applies the saved view's filters and sorts. Its first response and paginated responses contain page references, so the CLI retrieves each page to read its properties. Cached view queries expire automatically, but the CLI deletes them in `finally` as recommended by Notion.

The Views API caps one cached query at 10,000 matching rows. The CLI also honors `--limit`; its output marks results as truncated when fewer rows were loaded than `total_count`.

## Grouping

The CLI gets the grouping property from `view.configuration.group_by`, then resolves it against the data-source schema by stable property ID, falling back to the supplied property name.

Grouping is exact for:

- `status`, including grouping by individual option or status group;
- `select`, `multi_select`, `checkbox`, people, and relation;
- text-like properties when the view uses exact-value grouping.

For date buckets, numeric ranges, formula buckets, alphabet-prefix grouping, and unsupported future types, the CLI preserves readable raw values and marks grouping as approximate. Empty values appear as `No value`. This avoids pretending to reproduce Notion-specific bucket semantics that the CLI has not implemented.

## Errors

- `401 unauthorized`: token missing, invalid, or expired.
- `403 restricted_resource`: connection lacks the required read capability.
- `404 object_not_found`: wrong ID or the object/database is not shared with the connection.
- `400 validation_error`: an ID is for a different resource type or the request shape is invalid.
- `429 rate_limited`: retry later or reduce the result limit.

The CLI redacts the configured token from propagated API errors.

## Commands

```bash
# Connection identity and workspace
node .agents/skills/notion-board-api/scripts/notion-board-api.mjs check [--json]

# Database, view, data source, and schema metadata
node .agents/skills/notion-board-api/scripts/notion-board-api.mjs inspect <database-url-or-id> [--json]

# Exact saved-view contents grouped as configured
node .agents/skills/notion-board-api/scripts/notion-board-api.mjs board <board-url-or-view-id> [--view <view-id-or-url>] [--limit 100] [--json]
```
