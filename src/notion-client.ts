import {
  countActiveQueueStatuses,
  isQueueCounterTileBlock,
  isQueueCountersBlock,
  isQueueDashboardCalloutBlock,
  makeActiveQueueQueryBody,
  makeCreateBody,
  makeMarkdownUpdateBody,
  makeQueryBody,
  makeQueueCountersBlockBodies,
  makeQueueDashboardCalloutBody,
  makeUpdatePropertiesBody,
  makeUpdateTitleBody,
  QUEUE_COUNTER_ROWS,
  QUEUE_COUNTER_TILES,
  type QueuePayload,
  type QueueStatus,
  type QueueStatusCounts,
} from "./queue-core.js";

export const DEFAULT_QUEUE_PAGE_TITLE = "📥 Moja kolejka";
export const FALLBACK_QUEUE_PAGE_TITLE = "Moja kolejka";

export interface NotionClientOptions {
  token: string;
  dataSourceId: string;
  fetchImpl?: typeof fetch;
}

export class NotionRequestError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(`Notion request failed (${status}): ${message}`);
    this.name = "NotionRequestError";
    this.status = status;
  }
}

export class NotionClient {
  private readonly token: string;
  private readonly dataSourceId: string;
  private readonly fetchImpl: typeof fetch;
  private discoveredQueuePageId?: string;
  private readonly counterCallouts = new Map<string, string>();

  constructor(options: NotionClientOptions) {
    this.token = options.token;
    this.dataSourceId = options.dataSourceId;
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch;
  }

  private async request<T>(path: string, method: "GET" | "POST" | "PATCH" | "DELETE", body?: Record<string, unknown>): Promise<T> {
    const response = await this.fetchImpl(`https://api.notion.com/v1${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${this.token}`,
        "Content-Type": "application/json",
        "Notion-Version": "2026-03-11",
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await response.text();
    let parsed: unknown;
    try {
      parsed = text ? JSON.parse(text) : undefined;
    } catch {
      parsed = undefined;
    }
    if (!response.ok) {
      const message = typeof parsed === "object" && parsed !== null && "message" in parsed && typeof parsed.message === "string"
        ? parsed.message
        : text || response.statusText || "unknown error";
      throw new NotionRequestError(response.status, message.replaceAll(this.token, "[redacted]"));
    }
    return parsed as T;
  }

  async findPageBySessionId(sessionId: string): Promise<string | undefined> {
    const result = await this.request<{ results?: Array<{ id?: string }> }>(
      `/data_sources/${this.dataSourceId}/query`,
      "POST",
      makeQueryBody(sessionId),
    );
    return result.results?.find((page) => typeof page.id === "string")?.id;
  }

  private async searchPages(query: string): Promise<Array<Record<string, unknown>>> {
    const pages: Array<Record<string, unknown>> = [];
    let cursor: string | undefined;
    do {
      const result = await this.request<{ results?: unknown[]; next_cursor?: string | null }>(
        "/search",
        "POST",
        {
          query,
          filter: { property: "object", value: "page" },
          page_size: 100,
          ...(cursor ? { start_cursor: cursor } : {}),
        },
      );
      for (const page of result.results ?? []) {
        if (page && typeof page === "object") pages.push(page as Record<string, unknown>);
      }
      cursor = result.next_cursor ?? undefined;
    } while (cursor);
    return pages;
  }

  private pageTitle(page: Record<string, unknown>): string | undefined {
    const titleValues: unknown[] = [];
    const properties = page.properties;
    if (properties && typeof properties === "object") {
      for (const property of Object.values(properties as Record<string, unknown>)) {
        if (!property || typeof property !== "object") continue;
        const title = (property as Record<string, unknown>).title;
        if (Array.isArray(title)) titleValues.push(...title);
      }
    }
    if (Array.isArray(page.title)) titleValues.push(...page.title);
    const title = titleValues
      .map((item) => {
        if (!item || typeof item !== "object") return "";
        const value = item as Record<string, unknown>;
        if (typeof value.plain_text === "string") return value.plain_text;
        const text = value.text;
        return text && typeof text === "object" && typeof (text as Record<string, unknown>).content === "string"
          ? (text as Record<string, unknown>).content as string
          : "";
      })
      .join("")
      .trim();
    return title || undefined;
  }

  async findQueuePageByTitle(title = DEFAULT_QUEUE_PAGE_TITLE): Promise<string | undefined> {
    const titles = Array.from(new Set([title, FALLBACK_QUEUE_PAGE_TITLE]));
    for (const candidate of titles) {
      const page = (await this.searchPages(candidate)).find((result) =>
        result.object === "page"
        && this.pageTitle(result) === candidate
        && typeof result.id === "string",
      );
      if (page && typeof page.id === "string") return page.id;
    }
    return undefined;
  }

  async createPage(payload: QueuePayload): Promise<string> {
    const result = await this.request<{ id?: string }>("/pages", "POST", makeCreateBody(payload, this.dataSourceId));
    if (!result.id) throw new Error("Notion create page response did not contain an id");
    return result.id;
  }

  async updateProperties(pageId: string, payload: QueuePayload, options: { unpark?: boolean } = {}): Promise<void> {
    await this.request(`/pages/${encodeURIComponent(pageId)}`, "PATCH", makeUpdatePropertiesBody(payload, options));
  }

  async updateStatus(pageId: string, status: QueuePayload["waitingStatus"]): Promise<void> {
    await this.request(`/pages/${encodeURIComponent(pageId)}`, "PATCH", { properties: { Status: { status: { name: status } } } });
  }

  async updateTitle(pageId: string, title: string): Promise<void> {
    await this.request(`/pages/${encodeURIComponent(pageId)}`, "PATCH", makeUpdateTitleBody(title));
  }

  async updateMarkdown(pageId: string, payload: QueuePayload): Promise<void> {
    await this.request(`/pages/${encodeURIComponent(pageId)}/markdown`, "PATCH", makeMarkdownUpdateBody(payload));
  }

  private async listPageChildren(pageId: string): Promise<Array<Record<string, unknown>>> {
    const children: Array<Record<string, unknown>> = [];
    let cursor: string | undefined;
    do {
      const result = await this.request<{ results?: unknown[]; next_cursor?: string | null }>(
        `/blocks/${encodeURIComponent(pageId)}/children${cursor ? `?start_cursor=${encodeURIComponent(cursor)}` : ""}`,
        "GET",
      );
      for (const child of result.results ?? []) {
        if (child && typeof child === "object") children.push(child as Record<string, unknown>);
      }
      cursor = result.next_cursor ?? undefined;
    } while (cursor);
    return children;
  }

  async queryActiveStatusCounts(): Promise<QueueStatusCounts> {
    const pages: unknown[] = [];
    let cursor: string | undefined;
    do {
      const result = await this.request<{ results?: unknown[]; next_cursor?: string | null }>(
        `/data_sources/${encodeURIComponent(this.dataSourceId)}/query`,
        "POST",
        makeActiveQueueQueryBody(cursor),
      );
      pages.push(...(result.results ?? []));
      cursor = result.next_cursor ?? undefined;
    } while (cursor);
    return countActiveQueueStatuses(pages);
  }

  private isColumnList(block: Record<string, unknown>): boolean {
    return block.type === "column_list" || (block.column_list !== undefined && block.callout === undefined);
  }

  private async inspectCountersRow(
    columnListId: string,
    statuses: readonly QueueStatus[],
  ): Promise<boolean> {
    const columns = await this.listPageChildren(columnListId);
    if (columns.length !== statuses.length) return false;

    for (let index = 0; index < statuses.length; index += 1) {
      const column = columns[index];
      if (column.type !== "column" || typeof column.id !== "string") return false;
      const children = await this.listPageChildren(column.id);
      if (children.length !== 1) return false;
      const callout = children[0];
      if (typeof callout.id !== "string" || !isQueueCounterTileBlock(callout, statuses[index])) return false;
    }
    return true;
  }

  private async findCountersLayout(
    children: Array<Record<string, unknown>>,
    requiredFirstRowId?: string,
  ): Promise<{ rowIds: [string, string] } | undefined> {
    for (let firstIndex = 0; firstIndex < children.length; firstIndex += 1) {
      const firstBlock = children[firstIndex];
      if (!this.isColumnList(firstBlock) || typeof firstBlock.id !== "string") continue;
      if (requiredFirstRowId && firstBlock.id !== requiredFirstRowId) continue;
      if (!(await this.inspectCountersRow(firstBlock.id, QUEUE_COUNTER_ROWS[0]))) continue;

      for (let secondIndex = firstIndex + 1; secondIndex < children.length; secondIndex += 1) {
        const secondBlock = children[secondIndex];
        if (!this.isColumnList(secondBlock) || typeof secondBlock.id !== "string") continue;
        if (!(await this.inspectCountersRow(secondBlock.id, QUEUE_COUNTER_ROWS[1]))) continue;
        return { rowIds: [firstBlock.id, secondBlock.id] };
      }
    }
    return undefined;
  }

  private async isLegacyFiveColumnLayout(columnListId: string): Promise<boolean> {
    return this.inspectCountersRow(columnListId, QUEUE_COUNTER_TILES.map(({ status }) => status));
  }

  private async updateCounterCallout(calloutId: string, counts: QueueStatusCounts): Promise<void> {
    const body = makeQueueDashboardCalloutBody(counts);
    await this.request(`/blocks/${encodeURIComponent(calloutId)}`, "PATCH", {
      callout: body.callout as Record<string, unknown>,
    });
  }

  private async appendDashboardCallout(
    parentId: string,
    counts: QueueStatusCounts,
    ownerKey: string,
    after?: string,
  ): Promise<string> {
    const result = await this.request<{ results?: Array<Record<string, unknown>> }>(
      `/blocks/${encodeURIComponent(parentId)}/children`,
      "PATCH",
      {
        children: makeQueueCountersBlockBodies(counts),
        position: after
          ? { type: "after_block", after_block: { id: after } }
          : { type: "start" },
      },
    );
    const callout = (result.results ?? []).find((block) =>
      (block.type === "callout" || block.callout !== undefined) && typeof block.id === "string",
    );
    if (!callout || typeof callout.id !== "string") {
      throw new Error("Notion append response did not contain the new dashboard callout id");
    }
    this.counterCallouts.set(ownerKey, callout.id);
    return callout.id;
  }

  private async migrateBlocks(
    parentId: string,
    oldBlockIds: readonly string[],
    counts: QueueStatusCounts,
    ownerKey: string,
    after: string,
  ): Promise<void> {
    // Never delete an existing dashboard until Notion confirms the replacement.
    await this.appendDashboardCallout(parentId, counts, ownerKey, after);
    for (const oldBlockId of oldBlockIds) {
      await this.request(`/blocks/${encodeURIComponent(oldBlockId)}`, "DELETE");
    }
  }

  private blockParentId(block: Record<string, unknown>): string | undefined {
    const parent = block.parent;
    if (!parent || typeof parent !== "object") return undefined;
    const value = parent as Record<string, unknown>;
    if (typeof value.page_id === "string") return value.page_id;
    if (typeof value.block_id === "string") return value.block_id;
    return undefined;
  }

  async updateQueueCounters(pageId?: string, countersBlockId?: string): Promise<QueueStatusCounts> {
    const counts = await this.queryActiveStatusCounts();
    const explicitOwnerKey = countersBlockId ? `block:${countersBlockId}` : undefined;
    const cachedExplicit = explicitOwnerKey ? this.counterCallouts.get(explicitOwnerKey) : undefined;
    if (cachedExplicit) {
      await this.updateCounterCallout(cachedExplicit, counts);
      return counts;
    }

    if (countersBlockId) {
      const configuredBlock = await this.request<Record<string, unknown>>(`/blocks/${encodeURIComponent(countersBlockId)}`, "GET");
      const parentId = this.blockParentId(configuredBlock) ?? pageId;
      if (!parentId) throw new Error("Nie można ustalić rodzica skonfigurowanego dashboardu.");

      if (this.isColumnList(configuredBlock)) {
        const siblings = await this.listPageChildren(parentId);
        const layout = await this.findCountersLayout(siblings, countersBlockId);
        if (layout) {
          await this.migrateBlocks(parentId, layout.rowIds, counts, explicitOwnerKey as string, layout.rowIds[1]);
          return counts;
        }
        if (await this.isLegacyFiveColumnLayout(countersBlockId)) {
          await this.migrateBlocks(parentId, [countersBlockId], counts, explicitOwnerKey as string, countersBlockId);
          return counts;
        }
        throw new Error("AGENT_QUEUE_NOTION_COUNTERS_BLOCK_ID musi wskazywać pierwszy row układu 3+2 albo legacy column_list z pięcioma kafelkami.");
      }

      if (isQueueDashboardCalloutBlock(configuredBlock)) {
        this.counterCallouts.set(explicitOwnerKey as string, countersBlockId);
        await this.updateCounterCallout(countersBlockId, counts);
        return counts;
      }
      if (isQueueCountersBlock(configuredBlock)) {
        await this.migrateBlocks(parentId, [countersBlockId], counts, explicitOwnerKey as string, countersBlockId);
        return counts;
      }
      throw new Error("AGENT_QUEUE_NOTION_COUNTERS_BLOCK_ID musi wskazywać obecny callout, legacy callout albo obsługiwany column_list.");
    }

    const resolvedPageId = pageId ?? this.discoveredQueuePageId ?? (await this.findQueuePageByTitle());
    if (!resolvedPageId) {
      throw new Error(`Nie znaleziono strony „${DEFAULT_QUEUE_PAGE_TITLE}” ani „${FALLBACK_QUEUE_PAGE_TITLE}” przez Notion Search API.`);
    }
    if (!pageId) this.discoveredQueuePageId = resolvedPageId;
    const ownerKey = `page:${resolvedPageId}`;
    const cachedPage = this.counterCallouts.get(ownerKey);
    if (cachedPage) {
      await this.updateCounterCallout(cachedPage, counts);
      return counts;
    }

    const children = await this.listPageChildren(resolvedPageId);
    const layout = await this.findCountersLayout(children);
    if (layout) {
      await this.migrateBlocks(resolvedPageId, layout.rowIds, counts, ownerKey, layout.rowIds[1]);
      return counts;
    }

    for (const child of children) {
      if (!this.isColumnList(child) || typeof child.id !== "string") continue;
      if (await this.isLegacyFiveColumnLayout(child.id)) {
        await this.migrateBlocks(resolvedPageId, [child.id], counts, ownerKey, child.id);
        return counts;
      }
    }

    const legacyCallout = children.find(isQueueCountersBlock);
    if (legacyCallout && typeof legacyCallout.id === "string") {
      await this.migrateBlocks(resolvedPageId, [legacyCallout.id], counts, ownerKey, legacyCallout.id);
      return counts;
    }

    const currentCallout = children.find(isQueueDashboardCalloutBlock);
    if (currentCallout && typeof currentCallout.id === "string") {
      this.counterCallouts.set(ownerKey, currentCallout.id);
      await this.updateCounterCallout(currentCallout.id, counts);
      return counts;
    }

    await this.appendDashboardCallout(resolvedPageId, counts, ownerKey);
    return counts;
  }
}
