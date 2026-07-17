#!/usr/bin/env node

import { pathToFileURL } from "node:url";

export const TOKEN_ENV = "MACIEK_LAB_NOTION_API_KEY";
export const DEFAULT_NOTION_VERSION = "2026-03-11";
export const EMPTY_GROUP = "No value";

export class CliError extends Error {}

export class NotionApiError extends Error {
  constructor(status, code, message) {
    super(`Notion request failed (${status}${code ? ` ${code}` : ""}): ${message}`);
    this.name = "NotionApiError";
    this.status = status;
    this.code = code;
  }
}

export function normalizeNotionId(value) {
  if (typeof value !== "string" || !value.trim()) return undefined;
  const matches = value.trim().match(/[0-9a-f]{32}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi);
  if (!matches?.length) return undefined;
  const compact = matches.at(-1).replaceAll("-", "").toLowerCase();
  if (!/^[0-9a-f]{32}$/.test(compact)) return undefined;
  return `${compact.slice(0, 8)}-${compact.slice(8, 12)}-${compact.slice(12, 16)}-${compact.slice(16, 20)}-${compact.slice(20)}`;
}

export function parseNotionTarget(input) {
  if (typeof input !== "string" || !input.trim()) throw new CliError("Provide a Notion URL or ID.");
  const trimmed = input.trim();
  try {
    const url = new URL(trimmed);
    if (!/^https?:$/.test(url.protocol)) throw new Error("unsupported protocol");
    const databaseId = normalizeNotionId(url.searchParams.get("p") ?? "") ?? normalizeNotionId(url.pathname);
    const viewId = normalizeNotionId(url.searchParams.get("v") ?? "");
    if (!databaseId && !viewId) throw new CliError("The URL does not contain a Notion database or view ID.");
    return { databaseId, viewId, isUrl: true };
  } catch (error) {
    if (error instanceof CliError) throw error;
    const id = normalizeNotionId(trimmed);
    if (!id) throw new CliError(`Invalid Notion URL or ID: ${trimmed}`);
    return { id, isUrl: false };
  }
}

function redact(value, secret) {
  return String(value ?? "unknown error").replaceAll(secret, "[redacted]");
}

export class NotionApi {
  constructor({
    token,
    apiBase = process.env.NOTION_API || "https://api.notion.com",
    notionVersion = process.env.NOTION_VERSION || DEFAULT_NOTION_VERSION,
    fetchImpl = globalThis.fetch,
    timeoutMs = 20_000,
  }) {
    if (!token) throw new CliError(`${TOKEN_ENV} is not set.`);
    if (typeof fetchImpl !== "function") throw new CliError("This command requires Node.js 18+ with global fetch.");
    this.token = token;
    this.apiBase = apiBase.replace(/\/$/, "");
    this.notionVersion = notionVersion;
    this.fetchImpl = fetchImpl;
    this.timeoutMs = timeoutMs;
  }

  async request(path, { method = "GET", body } = {}) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.timeoutMs);
    let response;
    try {
      response = await this.fetchImpl(`${this.apiBase}/v1${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${this.token}`,
          "Notion-Version": this.notionVersion,
          ...(body === undefined ? {} : { "Content-Type": "application/json" }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: controller.signal,
      });
    } catch (error) {
      const message = error?.name === "AbortError" ? `request timed out after ${this.timeoutMs} ms` : error?.message;
      throw new NotionApiError(0, "network_error", redact(message, this.token));
    } finally {
      clearTimeout(timeout);
    }

    const text = await response.text();
    let payload;
    try {
      payload = text ? JSON.parse(text) : undefined;
    } catch {
      payload = undefined;
    }
    if (!response.ok) {
      const code = payload && typeof payload === "object" ? payload.code : undefined;
      const message = payload && typeof payload === "object" && typeof payload.message === "string"
        ? payload.message
        : text || response.statusText || "unknown error";
      throw new NotionApiError(response.status, code, redact(message, this.token));
    }
    return payload;
  }

  getSelf() {
    return this.request("/users/me");
  }

  getDatabase(id) {
    return this.request(`/databases/${encodeURIComponent(id)}`);
  }

  getDataSource(id) {
    return this.request(`/data_sources/${encodeURIComponent(id)}`);
  }

  getView(id) {
    return this.request(`/views/${encodeURIComponent(id)}`);
  }

  getPage(id) {
    return this.request(`/pages/${encodeURIComponent(id)}`);
  }

  createViewQuery(viewId, pageSize) {
    return this.request(`/views/${encodeURIComponent(viewId)}/queries`, {
      method: "POST",
      body: { page_size: pageSize },
    });
  }

  getViewQueryResults(viewId, queryId, cursor, pageSize) {
    const search = new URLSearchParams({ page_size: String(pageSize) });
    if (cursor) search.set("start_cursor", cursor);
    return this.request(`/views/${encodeURIComponent(viewId)}/queries/${encodeURIComponent(queryId)}?${search}`);
  }

  deleteViewQuery(viewId, queryId) {
    return this.request(`/views/${encodeURIComponent(viewId)}/queries/${encodeURIComponent(queryId)}`, { method: "DELETE" });
  }
}

export async function mapLimit(values, concurrency, mapper) {
  const results = new Array(values.length);
  let nextIndex = 0;
  async function worker() {
    while (nextIndex < values.length) {
      const index = nextIndex++;
      results[index] = await mapper(values[index], index);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, values.length) }, () => worker()));
  return results;
}

export async function querySavedView(api, viewId, limit, warn = (message) => console.error(message)) {
  let queryId;
  let totalCount = 0;
  const pageIds = [];
  try {
    const first = await api.createViewQuery(viewId, Math.min(100, limit));
    queryId = first?.id;
    if (!queryId) throw new CliError("Notion did not return a view query ID.");
    totalCount = Number.isFinite(first.total_count) ? first.total_count : 0;
    appendPageIds(pageIds, first.results, limit);

    let cursor = first.next_cursor;
    let hasMore = Boolean(first.has_more);
    while (hasMore && cursor && pageIds.length < limit) {
      const response = await api.getViewQueryResults(viewId, queryId, cursor, Math.min(100, limit - pageIds.length));
      appendPageIds(pageIds, response.results, limit);
      cursor = response.next_cursor;
      hasMore = Boolean(response.has_more);
    }

    const pages = await mapLimit(pageIds, 3, (pageId) => api.getPage(pageId));
    return {
      pages,
      totalCount,
      truncated: pageIds.length < totalCount,
      requestIncomplete: first?.request_status?.type === "incomplete",
    };
  } finally {
    if (queryId) {
      try {
        await api.deleteViewQuery(viewId, queryId);
      } catch (error) {
        warn(`Warning: temporary Notion view query cleanup failed; it will expire automatically. ${error.message}`);
      }
    }
  }
}

function appendPageIds(target, results, limit) {
  for (const page of results ?? []) {
    if (target.length >= limit) break;
    if (page && typeof page.id === "string") target.push(page.id);
  }
}

export function richTextToText(items) {
  if (!Array.isArray(items)) return "";
  return items.map((item) => item?.plain_text ?? item?.text?.content ?? "").join("").trim();
}

function samePropertyId(left, right) {
  if (typeof left !== "string" || typeof right !== "string") return false;
  const decode = (value) => {
    try {
      return decodeURIComponent(value);
    } catch {
      return value;
    }
  };
  return decode(left) === decode(right);
}

export function resolveSchemaProperty(dataSource, { property_id: propertyId, property_name: propertyName } = {}) {
  const properties = dataSource?.properties ?? {};
  for (const [name, property] of Object.entries(properties)) {
    if (samePropertyId(property?.id, propertyId)) return { name, ...property };
  }
  if (propertyName && properties[propertyName]) return { name: propertyName, ...properties[propertyName] };
  return undefined;
}

function titleSchemaProperty(dataSource) {
  for (const [name, property] of Object.entries(dataSource?.properties ?? {})) {
    if (property?.type === "title") return { name, ...property };
  }
  return undefined;
}

function titleForPage(page, titleProperty) {
  const value = titleProperty ? page?.properties?.[titleProperty.name] : undefined;
  return richTextToText(value?.title) || "(untitled)";
}

function formulaValue(formula) {
  if (!formula || typeof formula !== "object") return undefined;
  if (formula.type === "string") return formula.string;
  if (formula.type === "number") return formula.number;
  if (formula.type === "boolean") return formula.boolean ? "True" : "False";
  if (formula.type === "date") return formula.date?.start;
  return undefined;
}

export function groupValuesForPage(pageProperty, schemaProperty, groupBy) {
  if (!pageProperty) return [EMPTY_GROUP];
  const type = pageProperty.type ?? schemaProperty?.type ?? groupBy?.type;
  let values;
  switch (type) {
    case "status": {
      const status = pageProperty.status;
      if (!status) return [EMPTY_GROUP];
      if (groupBy?.group_by === "group") {
        const group = schemaProperty?.status?.groups?.find((candidate) => candidate.option_ids?.includes(status.id));
        return [group?.name ?? status.name ?? EMPTY_GROUP];
      }
      return [status.name ?? EMPTY_GROUP];
    }
    case "select":
      return [pageProperty.select?.name ?? EMPTY_GROUP];
    case "multi_select":
      values = pageProperty.multi_select?.map((item) => item.name).filter(Boolean);
      break;
    case "checkbox":
      return [pageProperty.checkbox ? "Checked" : "Unchecked"];
    case "people":
      values = pageProperty.people?.map((person) => person.name ?? person.person?.email ?? person.id).filter(Boolean);
      break;
    case "relation":
      values = pageProperty.relation?.map((relation) => relation.id).filter(Boolean);
      break;
    case "date":
      return [pageProperty.date?.start ?? EMPTY_GROUP];
    case "created_time":
    case "last_edited_time":
      return [pageProperty[type] ?? EMPTY_GROUP];
    case "number":
      return [pageProperty.number === null || pageProperty.number === undefined ? EMPTY_GROUP : String(pageProperty.number)];
    case "title":
      return [richTextToText(pageProperty.title) || EMPTY_GROUP];
    case "rich_text":
      return [richTextToText(pageProperty.rich_text) || EMPTY_GROUP];
    case "url":
    case "email":
    case "phone_number":
      return [pageProperty[type] || EMPTY_GROUP];
    case "unique_id": {
      const uniqueId = pageProperty.unique_id;
      return [uniqueId ? `${uniqueId.prefix ? `${uniqueId.prefix}-` : ""}${uniqueId.number}` : EMPTY_GROUP];
    }
    case "formula":
      return [String(formulaValue(pageProperty.formula) ?? EMPTY_GROUP)];
    default:
      return [`Unsupported: ${type ?? "unknown"}`];
  }
  return values?.length ? values : [EMPTY_GROUP];
}

function expectedGroups(schemaProperty, groupBy) {
  if (groupBy?.hide_empty_groups) return [];
  if (schemaProperty?.type === "status") {
    return (groupBy?.group_by === "group" ? schemaProperty.status?.groups : schemaProperty.status?.options)?.map((item) => item.name) ?? [];
  }
  if (schemaProperty?.type === "select" || schemaProperty?.type === "multi_select") {
    return schemaProperty[schemaProperty.type]?.options?.map((item) => item.name) ?? [];
  }
  if (schemaProperty?.type === "checkbox") return ["Unchecked", "Checked"];
  return [];
}

function hasExactGrouping(schemaProperty, groupBy) {
  if (["status", "select", "multi_select", "checkbox", "people", "relation"].includes(schemaProperty?.type)) return true;
  if (["title", "rich_text", "url", "email", "phone_number"].includes(schemaProperty?.type)) return groupBy?.group_by === "exact";
  return false;
}

export function buildBoardSummary({ database, dataSource, view, pages, totalCount, truncated, requestIncomplete }) {
  const groupBy = view?.configuration?.group_by;
  if (!groupBy) throw new CliError(`View "${view?.name ?? view?.id ?? "unknown"}" has no group_by configuration.`);
  const groupProperty = resolveSchemaProperty(dataSource, groupBy);
  if (!groupProperty) {
    throw new CliError(`Cannot resolve view grouping property ${groupBy.property_name ?? groupBy.property_id ?? "(unknown)"} in the data-source schema.`);
  }
  const titleProperty = titleSchemaProperty(dataSource);
  if (!titleProperty) throw new CliError("The data source has no title property.");

  const groups = new Map(expectedGroups(groupProperty, groupBy).map((name) => [name, []]));
  for (const page of pages) {
    const task = {
      id: page.id,
      title: titleForPage(page, titleProperty),
      url: page.url,
    };
    for (const value of groupValuesForPage(page.properties?.[groupProperty.name], groupProperty, groupBy)) {
      if (!groups.has(value)) groups.set(value, []);
      groups.get(value).push(task);
    }
  }

  return {
    database: {
      id: database?.id ?? view?.parent?.database_id,
      name: richTextToText(database?.title),
    },
    view: {
      id: view.id,
      name: view.name,
      type: view.type,
      filter: view.filter ?? null,
      sorts: view.sorts ?? null,
    },
    dataSource: {
      id: dataSource.id,
      name: richTextToText(dataSource.title),
    },
    titleProperty: titleProperty.name,
    groupBy: {
      property: groupProperty.name,
      type: groupProperty.type,
      mode: groupBy.group_by ?? null,
      exact: hasExactGrouping(groupProperty, groupBy),
    },
    count: pages.length,
    totalCount,
    truncated: Boolean(truncated),
    requestIncomplete: Boolean(requestIncomplete),
    groups: Array.from(groups, ([name, tasks]) => ({ name, count: tasks.length, tasks })),
  };
}

function schemaSummary(dataSource) {
  return {
    id: dataSource.id,
    name: richTextToText(dataSource.title),
    properties: Object.entries(dataSource.properties ?? {}).map(([name, property]) => ({
      id: property.id,
      name,
      type: property.type,
    })),
  };
}

function viewSummary(view) {
  const groupBy = view.configuration?.group_by;
  return {
    id: view.id,
    name: view.name,
    type: view.type,
    dataSourceId: view.data_source_id,
    filter: view.filter ?? null,
    sorts: view.sorts ?? null,
    quickFilters: view.quick_filters ?? null,
    groupBy: groupBy ? {
      propertyId: groupBy.property_id,
      propertyName: groupBy.property_name,
      type: groupBy.type,
      mode: groupBy.group_by ?? null,
      hideEmptyGroups: Boolean(groupBy.hide_empty_groups),
    } : null,
  };
}

function databaseSummary(database) {
  return {
    id: database.id,
    name: richTextToText(database.title),
    dataSources: database.data_sources ?? [],
  };
}

function parseArguments(argv) {
  const command = argv[0];
  const positional = [];
  const options = { json: false, limit: 100 };
  for (let index = 1; index < argv.length; index += 1) {
    const argument = argv[index];
    if (!argument.startsWith("--")) {
      positional.push(argument);
      continue;
    }
    if (argument === "--json") {
      options.json = true;
      continue;
    }
    if (argument === "--help") return { command: "help", positional: [], options };
    if (argument === "--limit" || argument === "--view") {
      const value = argv[++index];
      if (!value) throw new CliError(`Missing value for ${argument}.`);
      if (argument === "--limit") options.limit = Number(value);
      else options.view = value;
      continue;
    }
    throw new CliError(`Unknown option: ${argument}`);
  }
  if (!Number.isInteger(options.limit) || options.limit < 1 || options.limit > 10_000) {
    throw new CliError("--limit must be an integer between 1 and 10000.");
  }
  return { command, positional, options };
}

function printJson(value) {
  console.log(JSON.stringify(value, null, 2));
}

function printCheck(result) {
  console.log("Notion connection OK.");
  console.log(`Identity: ${result.name || result.id} (${result.type || "unknown"})`);
  if (result.workspaceName) console.log(`Workspace: ${result.workspaceName}`);
}

function printInspection(result) {
  console.log(`Database: ${result.database.name || "(untitled)"} (${result.database.id})`);
  if (result.view) {
    console.log(`View: ${result.view.name} [${result.view.type}] (${result.view.id})`);
    console.log(`Filters: ${result.view.filter ? "configured" : "none"}; sorts: ${result.view.sorts?.length ? "configured" : "none"}`);
    if (result.view.groupBy) console.log(`Group by: ${result.view.groupBy.propertyName || result.view.groupBy.propertyId} [${result.view.groupBy.type}]`);
  }
  for (const dataSource of result.dataSources) {
    console.log(`Data source: ${dataSource.name || "(untitled)"} (${dataSource.id})`);
    console.log("Properties:");
    for (const property of dataSource.properties) console.log(`- ${property.name} [${property.type}]`);
  }
}

function printBoard(summary) {
  console.log(`View: ${summary.view.name} [${summary.view.type}]`);
  console.log(`Database: ${summary.database.name || summary.database.id}`);
  console.log(`Group by: ${summary.groupBy.property} [${summary.groupBy.type}${summary.groupBy.mode ? `/${summary.groupBy.mode}` : ""}]`);
  console.log(`Tasks: ${summary.count}${summary.truncated ? ` of ${summary.totalCount} (truncated)` : ""}`);
  for (const group of summary.groups) {
    console.log(`\n${group.name} — ${group.count}`);
    for (const task of group.tasks) console.log(`- ${task.title}`);
  }
  if (!summary.groupBy.exact) console.log("\nWarning: view membership/order is exact, but this property type is grouped by readable raw values.");
  if (summary.requestIncomplete) console.log("\nWarning: Notion marked the cached view query as incomplete.");
}

function usage() {
  console.log(`Read-only Notion board utility

Usage:
  notion-board-api.mjs check [--json]
  notion-board-api.mjs inspect <database-url-or-id> [--json]
  notion-board-api.mjs board <board-url-or-view-id> [--view <view-id-or-url>] [--limit 100] [--json]

Environment:
  ${TOKEN_ENV}   required
  NOTION_API                   optional API base
  NOTION_VERSION               optional API version (default ${DEFAULT_NOTION_VERSION})`);
}

async function run(argv, env = process.env) {
  const { command, positional, options } = parseArguments(argv);
  if (!command || command === "help" || command === "--help" || command === "-h") {
    usage();
    return;
  }

  const api = new NotionApi({ token: env[TOKEN_ENV] });
  if (command === "check") {
    const self = await api.getSelf();
    const result = {
      ok: true,
      id: self.id,
      name: self.name,
      type: self.type,
      workspaceName: self.bot?.workspace_name ?? null,
      ownerType: self.bot?.owner?.type ?? null,
    };
    return options.json ? printJson(result) : printCheck(result);
  }

  if (command === "inspect") {
    const target = parseNotionTarget(positional[0]);
    const databaseId = target.databaseId ?? target.id;
    const database = await api.getDatabase(databaseId);
    const view = target.viewId ? await api.getView(target.viewId) : undefined;
    const references = view?.data_source_id
      ? [{ id: view.data_source_id }]
      : database.data_sources ?? [];
    const uniqueIds = [...new Set(references.map((item) => item.id).filter(Boolean))];
    const dataSources = await mapLimit(uniqueIds, 3, (id) => api.getDataSource(id));
    const result = {
      database: databaseSummary(database),
      view: view ? viewSummary(view) : null,
      dataSources: dataSources.map(schemaSummary),
    };
    return options.json ? printJson(result) : printInspection(result);
  }

  if (command === "board") {
    const target = parseNotionTarget(positional[0]);
    const explicitView = options.view ? parseNotionTarget(options.view) : undefined;
    const viewId = explicitView?.viewId ?? explicitView?.id ?? target.viewId ?? (!target.isUrl ? target.id : undefined);
    if (!viewId) throw new CliError("The board command requires a URL with v=<view-id>, a raw view ID, or --view <id>.");
    const view = await api.getView(viewId);
    if (!view.data_source_id) throw new CliError(`View "${view.name ?? view.id}" does not reference a data source.`);
    const [database, dataSource, query] = await Promise.all([
      api.getDatabase(view.parent?.database_id),
      api.getDataSource(view.data_source_id),
      querySavedView(api, viewId, options.limit),
    ]);
    const summary = buildBoardSummary({ database, dataSource, view, ...query });
    return options.json ? printJson(summary) : printBoard(summary);
  }

  throw new CliError(`Unknown command: ${command}`);
}

const isMain = process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url;
if (isMain) {
  run(process.argv.slice(2)).catch((error) => {
    console.error(error.message || String(error));
    process.exitCode = 1;
  });
}
