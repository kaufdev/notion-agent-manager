import assert from "node:assert/strict";
import test from "node:test";

import {
  buildBoardSummary,
  NotionApi,
  NotionApiError,
  normalizeNotionId,
  parseNotionTarget,
  querySavedView,
} from "../scripts/notion-board-api.mjs";

const databaseId = "3a0c950b-ec57-8078-bae5-ea65fc373733";
const viewId = "3a0c950b-ec57-80d7-a292-000c55b4273e";

test("normalizes IDs and parses database/view IDs from a Notion URL", () => {
  assert.equal(normalizeNotionId("3a0c950bec578078bae5ea65fc373733"), databaseId);
  assert.deepEqual(
    parseNotionTarget(`https://app.notion.com/p/3a0c950bec578078bae5ea65fc373733?v=3a0c950bec5780d7a292000c55b4273e&source=copy_link`),
    { databaseId, viewId, isUrl: true },
  );
});

test("builds status groups dynamically and preserves an empty visible option", () => {
  const summary = buildBoardSummary({
    database: { id: databaseId, title: [{ plain_text: "Agent Manager" }] },
    dataSource: {
      id: "data-source-1",
      title: [{ plain_text: "Tasks" }],
      properties: {
        Status: {
          id: "M%5EwK",
          type: "status",
          status: {
            options: [
              { id: "todo", name: "Not started" },
              { id: "doing", name: "In progress" },
              { id: "done", name: "Done" },
            ],
            groups: [],
          },
        },
        "Project name": { id: "title", type: "title", title: {} },
      },
    },
    view: {
      id: viewId,
      name: "By Status",
      type: "board",
      parent: { database_id: databaseId },
      filter: null,
      sorts: null,
      configuration: {
        group_by: {
          type: "status",
          property_id: "M^wK",
          property_name: "Status",
          group_by: "option",
          hide_empty_groups: false,
        },
      },
    },
    pages: [
      {
        id: "page-1",
        url: "https://notion.so/page-1",
        properties: {
          Status: { type: "status", status: { id: "todo", name: "Not started" } },
          "Project name": { type: "title", title: [{ plain_text: "First task" }] },
        },
      },
      {
        id: "page-2",
        url: "https://notion.so/page-2",
        properties: {
          Status: { type: "status", status: { id: "doing", name: "In progress" } },
          "Project name": { type: "title", title: [{ plain_text: "Second task" }] },
        },
      },
    ],
    totalCount: 2,
    truncated: false,
    requestIncomplete: false,
  });

  assert.equal(summary.groupBy.property, "Status");
  assert.equal(summary.groupBy.exact, true);
  assert.deepEqual(summary.groups.map(({ name, count }) => ({ name, count })), [
    { name: "Not started", count: 1 },
    { name: "In progress", count: 1 },
    { name: "Done", count: 0 },
  ]);
  assert.equal(summary.groups[0].tasks[0].title, "First task");
});

test("paginates a saved view, retrieves pages, and deletes the cached query", async () => {
  const calls = [];
  const api = {
    async createViewQuery(id, pageSize) {
      calls.push(["create", id, pageSize]);
      return {
        id: "query-1",
        total_count: 2,
        results: [{ id: "page-1" }],
        next_cursor: "cursor-1",
        has_more: true,
      };
    },
    async getViewQueryResults(id, queryId, cursor, pageSize) {
      calls.push(["results", id, queryId, cursor, pageSize]);
      return { results: [{ id: "page-2" }], next_cursor: null, has_more: false };
    },
    async getPage(id) {
      calls.push(["page", id]);
      return { id, properties: {} };
    },
    async deleteViewQuery(id, queryId) {
      calls.push(["delete", id, queryId]);
      return { deleted: true };
    },
  };

  const result = await querySavedView(api, viewId, 100);
  assert.deepEqual(result.pages.map((page) => page.id), ["page-1", "page-2"]);
  assert.equal(result.truncated, false);
  assert.deepEqual(calls.at(-1), ["delete", viewId, "query-1"]);
});

test("attempts query cleanup when page retrieval fails", async () => {
  let deleted = false;
  const api = {
    async createViewQuery() {
      return { id: "query-1", total_count: 1, results: [{ id: "page-1" }], has_more: false };
    },
    async getPage() {
      throw new Error("page failed");
    },
    async deleteViewQuery() {
      deleted = true;
    },
  };

  await assert.rejects(() => querySavedView(api, viewId, 100), /page failed/);
  assert.equal(deleted, true);
});

test("sends required headers and redacts the token from API errors", async () => {
  const calls = [];
  const api = new NotionApi({
    token: "secret-lab-token",
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      return new Response(JSON.stringify({
        object: "error",
        code: "unauthorized",
        message: "bad secret-lab-token",
      }), { status: 401 });
    },
  });

  await assert.rejects(
    () => api.getSelf(),
    (error) => error instanceof NotionApiError && error.message.includes("[redacted]") && !error.message.includes("secret-lab-token"),
  );
  assert.equal(calls[0].init.headers.Authorization, "Bearer secret-lab-token");
  assert.equal(calls[0].init.headers["Notion-Version"], "2026-03-11");
});
