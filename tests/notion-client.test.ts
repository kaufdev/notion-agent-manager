import { describe, expect, it } from "vitest";
import { NotionClient } from "../src/notion-client.js";
import { buildPayload } from "../src/queue-core.js";

const payload = buildPayload({
  title: "Client test",
  shortContext: "Test requestów Notion",
  expandedContext: "Treść testowa.",
  topics: ["Nagłówki"],
  checkpoint: "Payload sprawdzony.",
  needsFromUser: "Nic.",
  waitingStatus: "Odpowiedź gotowa",
}, "session-1", "/tmp/project", "2026-07-16T00:00:00.000Z");

type Call = { url: string; init: RequestInit };
const appendResponse = {
  results: [{ id: "dashboard-callout", type: "callout", callout: {} }],
};
const statuses = ["Agent pracuje", "Kod gotowy", "Odpowiedź gotowa", "Czeka na mnie", "Zablokowane"] as const;
const rows = [
  { id: "row-primary", statuses: statuses.slice(0, 3) },
  { id: "row-secondary", statuses: statuses.slice(3) },
];

function okJson(value: unknown): Response {
  return new Response(JSON.stringify(value), { status: 200 });
}
function statusQueryResult(): Response {
  return okJson({ results: [{ properties: { Zamknięte: { checkbox: false }, Status: { status: { name: "Kod gotowy" } } } }] });
}
function callout(id: string, status: string): Record<string, unknown> {
  return { id, type: "callout", callout: { rich_text: [{ plain_text: `0\n${status}` }] } };
}
function columnChildren(rowStatuses: readonly string[]): Record<string, unknown> {
  return { results: rowStatuses.map((status, index) => ({ id: `column-${index}-${status}`, type: "column", column: {} })) };
}

function basicClient(calls: Call[], responder: (url: string, init: RequestInit) => Response | undefined): NotionClient {
  return new NotionClient({
    token: "secret-test-token",
    dataSourceId: "data-source-1",
    fetchImpl: async (url, init = {}) => {
      const requestUrl = String(url);
      calls.push({ url: requestUrl, init });
      return responder(requestUrl, init) ?? okJson({});
    },
  });
}

describe("Notion client", () => {
  it("sends the required headers and markdown endpoint", async () => {
    const calls: Call[] = [];
    const client = basicClient(calls, () => okJson({ id: "page-1", results: [] }));
    await client.createPage(payload);
    await client.updateMarkdown("page-1", payload);
    expect(calls[0].url).toBe("https://api.notion.com/v1/pages");
    expect(calls[0].init.headers).toMatchObject({ Authorization: "Bearer secret-test-token", "Notion-Version": "2026-03-11" });
    expect(calls[1].url).toBe("https://api.notion.com/v1/pages/page-1/markdown");
  });

  it("updates parked state without touching other page properties", async () => {
    const calls: Call[] = [];
    const client = basicClient(calls, () => okJson({}));
    await client.updateProperties("page-1", payload, { unpark: true });
    expect(JSON.parse(String(calls[0].init.body))).toEqual(expect.objectContaining({
      properties: expect.objectContaining({ Zaparkowane: { checkbox: false } }),
    }));
  });

  it("updates only Nazwa when manually retitling", async () => {
    const calls: Call[] = [];
    const client = basicClient(calls, () => okJson({ id: "page-1" }));
    await client.updateTitle("page-1", "Stały cel sesji");
    expect(calls).toHaveLength(1);
    expect(JSON.parse(String(calls[0].init.body))).toEqual({ properties: { Nazwa: { title: [{ type: "text", text: { content: "Stały cel sesji" } }] } } });
  });

  it("updates one existing current callout without migration or duplicates", async () => {
    const calls: Call[] = [];
    const client = basicClient(calls, (url, init) => {
      if (url.includes("/data_sources/") && url.endsWith("/query")) return statusQueryResult();
      if (url.endsWith("/blocks/queue-page/children")) return okJson({ results: [{ id: "dashboard-callout", type: "callout", callout: { rich_text: [{ plain_text: "0\nAgent pracuje" }] } }] });
      return okJson({});
    });
    await client.updateQueueCounters("queue-page");
    const updates = calls.filter((call) => call.init.method === "PATCH" && call.url.includes("/blocks/dashboard-callout"));
    expect(updates).toHaveLength(1);
    expect(JSON.parse(String(updates[0].init.body))).toMatchObject({ callout: { rich_text: [{ text: { content: "0" } }, { text: { content: "\nAgent pracuje" } }] } });
    expect(calls.some((call) => call.init.method === "DELETE")).toBe(false);
  });

  it.each([
    ["legacy 3+2", "row-primary", ["row-primary", "row-secondary"]],
    ["legacy five-column", "legacy-five", ["legacy-five"]],
  ])("migrates %s to one callout, appending before DELETE", async (_name, configuredId, oldIds) => {
    const calls: Call[] = [];
    const legacy = configuredId === "legacy-five" ? statuses.map((status, i) => ({ id: `legacy-column-${i}`, status })) : undefined;
    const client = basicClient(calls, (url, init) => {
      if (url.includes("/data_sources/") && url.endsWith("/query")) return statusQueryResult();
      if (url.endsWith(`/blocks/${configuredId}`) && init.method === "GET") return okJson({ id: configuredId, type: "column_list", parent: { page_id: "queue-page" }, column_list: {} });
      if (url.endsWith("/blocks/queue-page/children") && init.method === "GET") {
        return okJson({ results: oldIds.map((id) => ({ id, type: "column_list", column_list: {} })) });
      }
      if (url.endsWith(`/blocks/${configuredId}/children`) || rows.some((row) => url.endsWith(`/blocks/${row.id}/children`))) {
        const values = legacy ?? rows.find((row) => url.endsWith(`/blocks/${row.id}/children`))?.statuses.map((status) => ({ id: status, status })) ?? [];
        return okJson(columnChildren(values.map((item) => item.status)));
      }
      if (url.includes("/blocks/column-") && url.endsWith("/children")) {
        const allStatuses = legacy?.map((item) => item.status) ?? rows.flatMap((row) => [...row.statuses]);
        const decodedUrl = decodeURIComponent(url);
        const status = allStatuses.find((item) => decodedUrl.includes(item));
        return okJson({ results: status ? [callout(`old-${status}`, status)] : [] });
      }
      if (url.endsWith("/blocks/queue-page/children") && init.method === "PATCH") return okJson(appendResponse);
      return okJson({});
    });

    await client.updateQueueCounters(undefined, configuredId);
    await client.updateQueueCounters(undefined, configuredId);
    const append = calls.find((call) => call.url.endsWith("/blocks/queue-page/children") && call.init.method === "PATCH");
    expect(JSON.parse(String(append?.init.body))).toMatchObject({ children: [{ type: "callout" }] });
    expect(calls.filter((call) => call.url.endsWith("/blocks/queue-page/children") && call.init.method === "PATCH")).toHaveLength(1);
    expect(calls.filter((call) => call.init.method === "DELETE").map((call) => call.url.split("/").at(-1))).toEqual(oldIds);
    expect(calls.filter((call) => call.init.method === "PATCH" && call.url.includes("/blocks/dashboard-callout"))).toHaveLength(1);
    expect(calls.indexOf(append as Call)).toBeLessThan(calls.findIndex((call) => call.init.method === "DELETE"));
  });

  it("migrates a legacy wide callout to one new callout before DELETE", async () => {
    const calls: Call[] = [];
    const client = basicClient(calls, (url, init) => {
      if (url.includes("/data_sources/") && url.endsWith("/query")) return statusQueryResult();
      if (url.endsWith("/blocks/legacy-callout") && init.method === "GET") return okJson({ id: "legacy-callout", type: "callout", parent: { page_id: "queue-page" }, callout: { rich_text: [{ plain_text: "Agent pracuje: 0 | Kod gotowy: 0 | Odpowiedź gotowa: 0 | Czeka na mnie: 0 | Zablokowane: 0" }] } });
      if (url.endsWith("/blocks/queue-page/children") && init.method === "GET") return okJson({ results: [awaitableLegacyCallout()] });
      if (url.endsWith("/blocks/queue-page/children") && init.method === "PATCH") return okJson(appendResponse);
      return okJson({});
    });
    await client.updateQueueCounters(undefined, "legacy-callout");
    const append = calls.find((call) => call.init.method === "PATCH" && call.url.endsWith("/blocks/queue-page/children"));
    expect(JSON.parse(String(append?.init.body))).toMatchObject({ children: [{ type: "callout" }] });
    expect(calls.findIndex((call) => call.init.method === "DELETE")).toBeGreaterThan(calls.indexOf(append as Call));
  });

  it("queries by session ID before creating a page", async () => {
    const calls: string[] = [];
    const client = new NotionClient({ token: "secret-test-token", dataSourceId: "data-source-1", fetchImpl: async (url) => { calls.push(String(url)); return okJson({ results: [{ id: "existing-page" }] }); } });
    await expect(client.findPageBySessionId("session-1")).resolves.toBe("existing-page");
    expect(calls[0]).toContain("/data_sources/data-source-1/query");
  });

  it("autodiscovers the queue page and appends one callout when absent", async () => {
    const calls: Call[] = [];
    const client = basicClient(calls, (url, init) => {
      if (url.endsWith("/search")) return okJson({ results: [{ object: "page", id: "queue-page", properties: { title: { title: [{ plain_text: "Moja kolejka" }] } } }] });
      if (url.includes("/data_sources/") && url.endsWith("/query")) return statusQueryResult();
      if (url.endsWith("/blocks/queue-page/children") && init.method === "GET") return okJson({ results: [] });
      if (url.endsWith("/blocks/queue-page/children") && init.method === "PATCH") return okJson(appendResponse);
      return okJson({});
    });
    await expect(client.updateQueueCounters()).resolves.toMatchObject({ "Kod gotowy": 1 });
    const append = calls.find((call) => call.init.method === "PATCH");
    expect(JSON.parse(String(append?.init.body))).toMatchObject({ position: { type: "start" }, children: [{ type: "callout" }] });
  });
});

function awaitableLegacyCallout(): Record<string, unknown> {
  return { id: "legacy-callout", type: "callout", callout: { rich_text: [{ plain_text: "Agent pracuje: 0 | Kod gotowy: 0 | Odpowiedź gotowa: 0 | Czeka na mnie: 0 | Zablokowane: 0" }] } };
}
