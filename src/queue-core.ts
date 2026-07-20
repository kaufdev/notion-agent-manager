export const NOTION_VERSION = "2026-03-11";
export const DEFAULT_DATA_SOURCE_ID = "c574e43a-cef3-4876-b762-9508112c291f";
export const DEFAULT_DRY_RUN_FILE = "~/.pi/agent-queue/last-payload.json";

export const WAITING_STATUSES = ["Czeka na mnie", "Zablokowane", "Kod gotowy", "Odpowiedź gotowa"] as const;
export const ALL_STATUSES = ["Agent pracuje", ...WAITING_STATUSES] as const;
export type WaitingStatus = (typeof WAITING_STATUSES)[number];
export type QueueStatus = (typeof ALL_STATUSES)[number];

export interface QueueStatusCounts {
  "Agent pracuje": number;
  "Kod gotowy": number;
  "Odpowiedź gotowa": number;
  "Czeka na mnie": number;
  "Zablokowane": number;
}

export const EMPTY_QUEUE_STATUS_COUNTS: QueueStatusCounts = {
  "Agent pracuje": 0,
  "Kod gotowy": 0,
  "Odpowiedź gotowa": 0,
  "Czeka na mnie": 0,
  "Zablokowane": 0,
};
export type QueueMode = "off" | "dry-run" | "live";
export type SyncStatus = "synced" | "pending" | "error";

/** Agent Queue only applies to sessions backed by a persisted session file. */
export function isQueueSessionEligible(isPersisted: boolean, isSubagent = false): boolean {
  return isPersisted === true && isSubagent === false;
}

/**
 * pi-subagents marks every child session with this custom entry. Keep this
 * detection structural so persisted subagent sessions never create queue cards.
 */
export function isSubagentSession(entries: readonly unknown[]): boolean {
  return entries.some((entry) => {
    if (!entry || typeof entry !== "object") return false;
    const value = entry as { type?: unknown; customType?: unknown };
    return value.type === "custom" && value.customType === "subagent-session";
  });
}

export function shouldActivateQueueTool(sessionEligible: boolean, mode: QueueMode): boolean {
  return sessionEligible && mode !== "off";
}

export interface HandoffInput {
  title: string;
  shortContext: string;
  expandedContext: string;
  topics: string[];
  checkpoint: string;
  needsFromUser: string;
  waitingStatus: WaitingStatus;
}

export interface NormalizedHandoff {
  title: string;
  shortContext: string;
  expandedContext: string;
  topics: string[];
  checkpoint: string;
  needsFromUser: string;
  waitingStatus: WaitingStatus;
}

export interface QueuePayload extends Omit<NormalizedHandoff, "waitingStatus"> {
  waitingStatus: QueueStatus;
  /** The user's request that produced the current round's answer. */
  userPrompt: string;
  date: string;
  sessionId: string;
  project: string;
}

export interface CanonicalTitleState {
  canonicalTitle?: string;
  titleFinalized: boolean;
}

export interface CanonicalTitleMigrationInput {
  canonicalTitle?: string;
  titleFinalized?: boolean;
  hasPersistedState: boolean;
  hasTitleLifecycleState: boolean;
  sessionName?: string;
  lastHandoffTitle?: string;
  lastPayloadTitle?: string;
}

export interface CanonicalTitleResolution extends CanonicalTitleState {
  finalizedNow: boolean;
  usedExistingSessionName: boolean;
}

export interface NotionTextProperty {
  rich_text: Array<{ type: "text"; text: { content: string } }>;
}

export type NotionProperties = Record<string, unknown>;

const LIMITS = {
  title: 200,
  shortContext: 140,
  expandedContext: 1800,
  topic: 120,
  checkpoint: 500,
  needsFromUser: 1000,
  userPrompt: 5000,
  sessionId: 100,
  project: 200,
  markdown: 7000,
} as const;

export function clamp(value: string, max: number): string {
  const normalized = value.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  if (normalized.length <= max) return normalized;
  return `${normalized.slice(0, Math.max(0, max - 1)).trimEnd()}…`;
}

function words(value: string): string[] {
  return value.split(/\s+/).filter(Boolean);
}

function sentenceLimit(value: string, maxSentences: number): string {
  const parts = value.match(/[^.!?]+[.!?]+|[^.!?]+$/g)?.map((part) => part.trim()).filter(Boolean) ?? [];
  return parts.slice(0, maxSentences).join(" ");
}

function cleanTopic(value: string): string {
  return clamp(
    value
      .replace(/^\s*(?:[-*+]\s+|\d+[.)]\s+)/, "")
      .replace(/^#{1,6}\s+/, "")
      .replace(/^\*\*(.*?)\*\*:?\s*$/, "$1")
      .replace(/^__(.*?)__:?\s*$/, "$1")
      .replace(/[`*_]/g, "")
      .trim(),
    LIMITS.topic,
  );
}

function normalizeShortContext(value: string, title: string): string {
  const candidate = words(clamp(value, LIMITS.shortContext));
  const fallback = words(title);
  const result = candidate.length > 0 ? candidate : fallback;
  if (result.length < 3) {
    for (const word of [...fallback, "bieżąca", "sesja"]) {
      if (result.length >= 3) break;
      if (!result.includes(word)) result.push(word);
    }
  }
  return result.slice(0, 7).join(" ") || "Ostatnia odpowiedź agenta";
}

export function normalizeHandoff(input: HandoffInput): NormalizedHandoff {
  const title = clamp(input.title, LIMITS.title) || "Sesja Pi";
  const expanded = sentenceLimit(clamp(input.expandedContext, LIMITS.expandedContext), 3);
  const topics = Array.from(
    new Set(
      (Array.isArray(input.topics) ? input.topics : [])
        .map(cleanTopic)
        .filter(Boolean),
    ),
  ).slice(0, 50);

  return {
    title,
    shortContext: normalizeShortContext(input.shortContext, title),
    expandedContext: expanded || "Agent zakończył bieżącą rundę pracy.",
    topics,
    checkpoint: clamp(input.checkpoint, LIMITS.checkpoint) || "Bieżąca runda została zakończona.",
    needsFromUser: clamp(input.needsFromUser, LIMITS.needsFromUser) || "Brak dodatkowych informacji.",
    waitingStatus: WAITING_STATUSES.includes(input.waitingStatus) ? input.waitingStatus : "Odpowiedź gotowa",
  };
}

export function titleFromPrompt(prompt: string): string {
  const cleaned = clamp(prompt, LIMITS.title).replace(/^(please|proszę)\s+/i, "");
  return cleaned || "Sesja Pi";
}

export function canonicalTitleFromInput(value: string | undefined): string | undefined {
  if (typeof value !== "string") return undefined;
  return clamp(value, LIMITS.title) || undefined;
}

export function titleForInitialPayload(canonicalTitle: string | undefined, prompt: string): string {
  return canonicalTitleFromInput(canonicalTitle) ?? titleFromPrompt(prompt);
}

export function withCanonicalTitle<T extends { title: string }>(value: T, canonicalTitle: string): T {
  return { ...value, title: canonicalTitleFromInput(canonicalTitle) ?? "Sesja Pi" };
}

export function finalizeCanonicalTitle(
  current: CanonicalTitleState,
  proposedTitle: string,
  existingSessionName?: string,
): CanonicalTitleResolution {
  const currentTitle = canonicalTitleFromInput(current.canonicalTitle);
  if (current.titleFinalized && currentTitle) {
    return {
      canonicalTitle: currentTitle,
      titleFinalized: true,
      finalizedNow: false,
      usedExistingSessionName: false,
    };
  }

  const sessionTitle = canonicalTitleFromInput(existingSessionName);
  const canonicalTitle = sessionTitle
    ?? canonicalTitleFromInput(proposedTitle)
    ?? currentTitle
    ?? "Sesja Pi";
  return {
    canonicalTitle,
    titleFinalized: true,
    finalizedNow: !current.titleFinalized,
    usedExistingSessionName: Boolean(sessionTitle),
  };
}

export function migrateCanonicalTitle(input: CanonicalTitleMigrationInput): CanonicalTitleState {
  const persistedTitle = canonicalTitleFromInput(input.canonicalTitle);
  if (input.hasTitleLifecycleState) {
    const recoveredTitle = persistedTitle
      ?? canonicalTitleFromInput(input.sessionName)
      ?? canonicalTitleFromInput(input.lastHandoffTitle)
      ?? canonicalTitleFromInput(input.lastPayloadTitle);
    return {
      canonicalTitle: recoveredTitle ?? (input.titleFinalized === true ? "Sesja Pi" : undefined),
      titleFinalized: input.titleFinalized === true,
    };
  }

  const migratedTitle = canonicalTitleFromInput(input.sessionName)
    ?? canonicalTitleFromInput(input.lastHandoffTitle)
    ?? canonicalTitleFromInput(input.lastPayloadTitle);
  if (input.hasPersistedState || migratedTitle) {
    return { canonicalTitle: migratedTitle ?? "Sesja Pi", titleFinalized: true };
  }
  return { titleFinalized: false };
}

export function handoffForUserQuestion(input: unknown, title: string): NormalizedHandoff {
  const rawQuestions = input && typeof input === "object" && Array.isArray((input as { questions?: unknown }).questions)
    ? (input as { questions: unknown[] }).questions
    : [];
  const questions = rawQuestions
    .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object")
    .map((item) => ({
      question: typeof item.question === "string" ? clamp(item.question, 500) : "",
      header: typeof item.header === "string" ? clamp(item.header, LIMITS.topic) : "",
    }))
    .filter((item) => item.question);
  const topics = questions.map((item) => cleanTopic(item.header || item.question)).filter(Boolean);
  const needsFromUser = questions.length > 0
    ? questions.map((item) => item.question).join(" ")
    : "Odpowiedz na pytanie wyświetlone przez agenta.";
  const expandedContext = questions.length === 1
    ? `Agent czeka na odpowiedź użytkownika: ${questions[0].question}`
    : questions.length > 1
      ? `Agent czeka na odpowiedzi użytkownika na ${questions.length} pytań: ${questions.map((item) => item.question).join(" ")}`
      : "Agent wyświetlił interaktywne pytanie i czeka na odpowiedź użytkownika.";

  return normalizeHandoff({
    title,
    shortContext: topics[0] ? `Odpowiedź na pytanie: ${topics[0]}` : "Agent czeka na odpowiedź",
    expandedContext,
    topics,
    checkpoint: "Agent wstrzymał pracę do czasu odpowiedzi użytkownika.",
    needsFromUser,
    waitingStatus: "Czeka na mnie",
  });
}

export function workingPayloadAfterUserQuestion(previous: QueuePayload, date = new Date().toISOString()): QueuePayload {
  return {
    ...previous,
    shortContext: "Agent analizuje odpowiedź użytkownika",
    expandedContext: "Użytkownik odpowiedział na pytanie agenta. Agent wznowił pracę.",
    checkpoint: "Odpowiedź użytkownika została przekazana agentowi.",
    needsFromUser: "Agent kontynuuje pracę; obecnie nie potrzebuje kolejnej odpowiedzi.",
    waitingStatus: "Agent pracuje",
    date,
  };
}

function markdownText(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/([`*_{}\[\]()<>#+\-.!|])/g, "\\$1");
}

export function buildMarkdown(handoff: Pick<NormalizedHandoff, "expandedContext" | "topics" | "checkpoint" | "needsFromUser"> & { userPrompt?: string }): string {
  const topics = handoff.topics.length > 0 ? handoff.topics.map((topic) => `- ${markdownText(topic)}`).join("\n") : "- Brak wyodrębnionych tematów";
  const markdown = [
    "## O co poprosiłem",
    "",
    markdownText(handoff.userPrompt || "Brak zapisanego promptu."),
    "",
    "## Kontekst odpowiedzi",
    "",
    markdownText(handoff.expandedContext),
    "",
    "## Zakres odpowiedzi",
    "",
    topics,
    "",
    "## Checkpoint",
    "",
    markdownText(handoff.checkpoint),
    "",
    "## Potrzebuje ode mnie",
    "",
    markdownText(handoff.needsFromUser),
  ].join("\n");
  return markdown.slice(0, LIMITS.markdown);
}

function textProperty(value: string): NotionTextProperty {
  return { rich_text: [{ type: "text", text: { content: value } }] };
}

export function notionProperties(payload: QueuePayload, includeUserDefaults = false): NotionProperties {
  const properties: NotionProperties = {
    Nazwa: { title: [{ type: "text", text: { content: payload.title } }] },
    Status: { status: { name: payload.waitingStatus } },
    "Kontekst krótki": textProperty(payload.shortContext),
    Checkpoint: textProperty(payload.checkpoint),
    "Kontekst odpowiedzi": textProperty(payload.expandedContext),
    "Potrzebuje ode mnie": textProperty(payload.needsFromUser),
    "Ostatnia aktualizacja": { date: { start: payload.date } },
    Projekt: textProperty(payload.project),
    "Pi Session ID": textProperty(payload.sessionId),
  };
  if (includeUserDefaults) {
    properties.Priorytet = { select: { name: "Średni" } };
    properties.Zamknięte = { checkbox: false };
    properties.Zaparkowane = { checkbox: false };
  }
  return properties;
}

export function buildPayload(
  handoff: HandoffInput | NormalizedHandoff,
  sessionId: string,
  project: string,
  date = new Date().toISOString(),
  userPrompt = "",
): QueuePayload {
  const normalized = normalizeHandoff(handoff as HandoffInput);
  return {
    ...normalized,
    userPrompt: clamp(userPrompt, LIMITS.userPrompt) || "Brak zapisanego promptu.",
    date,
    sessionId: clamp(sessionId, LIMITS.sessionId),
    project: clamp(project, LIMITS.project),
  };
}

export function fallbackHandoff(markdown: string): NormalizedHandoff {
  const source = markdown.replace(/\r/g, "");
  const lines = source.split("\n").map((line) => line.trim()).filter(Boolean);
  const headingTopics = lines
    .filter((line) => /^#{1,6}\s+/.test(line))
    .map(cleanTopic)
    .filter((topic) => !/^kontext odpowiedzi$|^zakres odpowiedzi$|^checkpoint$|^potrzebuje ode mnie$/i.test(topic));
  const listTopics = lines
    .map((line) => line.match(/^(?:[-*+]\s+|\d+[.)]\s+)(.*)$/)?.[1])
    .filter((value): value is string => Boolean(value))
    .map(cleanTopic)
    .filter((topic) => topic.split(/\s+/).length <= 14);
  const boldTopics = lines
    .map((line) => line.match(/^\*\*(.+?)\*\*:?$/)?.[1])
    .filter((value): value is string => Boolean(value))
    .map(cleanTopic);
  const topics = Array.from(new Set([...headingTopics, ...boldTopics, ...listTopics])).slice(0, 50);
  const titleLine = lines.find((line) => /^#\s+/.test(line)) ?? lines.find((line) => !/^#{1,6}\s+/.test(line) && !/^[-*+]\s+/.test(line));
  const title = cleanTopic(titleLine ?? "Sesja Pi") || "Sesja Pi";
  const prose = lines
    .filter((line) => !/^#{1,6}\s+/.test(line) && !/^[-*+]\s+/.test(line) && !/^\d+[.)]\s+/.test(line))
    .map((line) => line.replace(/\*\*/g, "").replace(/[`*_]/g, "").trim())
    .filter(Boolean)
    .join(" ");
  const checkpointLine = lines.find((line) => /^checkpoint\s*:/i.test(line));
  const needsLine = lines.find((line) => /^(?:potrzebuje ode mnie|next steps?|następny krok)\s*:/i.test(line));
  const shortSeed = topics[0] ?? title;
  return normalizeHandoff({
    title,
    shortContext: shortSeed,
    expandedContext: sentenceLimit(prose || `Odpowiedź dotyczy: ${title}.`, 3),
    topics,
    checkpoint: checkpointLine?.replace(/^checkpoint\s*:\s*/i, "") ?? "Odpowiedź została przygotowana.",
    needsFromUser: needsLine?.replace(/^(?:potrzebuje ode mnie|next steps?|następny krok)\s*:\s*/i, "") ?? "Przeczytania ostatniej odpowiedzi.",
    waitingStatus: "Odpowiedź gotowa",
  });
}

export function makeQueryBody(sessionId: string): Record<string, unknown> {
  return {
    filter: { property: "Pi Session ID", rich_text: { equals: sessionId } },
    page_size: 1,
  };
}

export function makeActiveQueueQueryBody(startCursor?: string): Record<string, unknown> {
  return {
    filter: {
      and: [
        { property: "Zamknięte", checkbox: { equals: false } },
        { property: "Zaparkowane", checkbox: { equals: false } },
      ],
    },
    page_size: 100,
    ...(startCursor ? { start_cursor: startCursor } : {}),
  };
}

function propertyValue(page: unknown, propertyName: string, valueName: string): unknown {
  if (!page || typeof page !== "object") return undefined;
  const properties = (page as { properties?: unknown }).properties;
  if (!properties || typeof properties !== "object") return undefined;
  const property = (properties as Record<string, unknown>)[propertyName];
  if (!property || typeof property !== "object") return undefined;
  return (property as Record<string, unknown>)[valueName];
}

export function countActiveQueueStatuses(pages: readonly unknown[]): QueueStatusCounts {
  const counts: QueueStatusCounts = { ...EMPTY_QUEUE_STATUS_COUNTS };
  for (const page of pages) {
    if (propertyValue(page, "Zamknięte", "checkbox") !== false) continue;
    if (propertyValue(page, "Zaparkowane", "checkbox") === true) continue;
    const status = propertyValue(page, "Status", "status");
    const name = status && typeof status === "object" && typeof (status as { name?: unknown }).name === "string"
      ? (status as { name: string }).name
      : undefined;
    if (name && Object.prototype.hasOwnProperty.call(counts, name)) {
      counts[name as QueueStatus] += 1;
    }
  }
  return counts;
}

export function formatQueueStatusCounters(counts: QueueStatusCounts): string {
  return [
    `Agent pracuje: ${counts["Agent pracuje"]}`,
    `Kod gotowy: ${counts["Kod gotowy"]}`,
    `Odpowiedź gotowa: ${counts["Odpowiedź gotowa"]}`,
    `Czeka na mnie: ${counts["Czeka na mnie"]}`,
    `Zablokowane: ${counts["Zablokowane"]}`,
  ].join("  |  ");
}

export const QUEUE_COUNTER_TILES = [
  { status: "Agent pracuje", icon: "⚡", color: "yellow_background" },
  { status: "Kod gotowy", icon: "🧩", color: "green_background" },
  { status: "Odpowiedź gotowa", icon: "💬", color: "blue_background" },
  { status: "Czeka na mnie", icon: "🙋", color: "orange_background" },
  { status: "Zablokowane", icon: "⛔", color: "red_background" },
] as const satisfies ReadonlyArray<{ status: QueueStatus; icon: string; color: string }>;

export const QUEUE_COUNTER_ROWS = [
  ["Agent pracuje", "Kod gotowy", "Odpowiedź gotowa"],
  ["Czeka na mnie", "Zablokowane"],
] as const satisfies ReadonlyArray<ReadonlyArray<QueueStatus>>;

export function makeQueueCounterCalloutBody(status: QueueStatus, count: number): Record<string, unknown> {
  const tile = QUEUE_COUNTER_TILES.find((candidate) => candidate.status === status);
  if (!tile) throw new Error(`Unknown queue counter status: ${status}`);
  return {
    object: "block",
    type: "callout",
    callout: {
      rich_text: [
        { type: "text", text: { content: String(count) }, annotations: { bold: true } },
        { type: "text", text: { content: `\n${tile.status}` } },
      ],
      icon: { type: "emoji", emoji: tile.icon },
      color: tile.color,
    },
  };
}

/** The only dashboard block: a native callout for records currently worked on by an agent. */
export function makeQueueDashboardCalloutBody(counts: QueueStatusCounts): Record<string, unknown> {
  return makeQueueCounterCalloutBody("Agent pracuje", counts["Agent pracuje"]);
}

/**
 * Returns the current dashboard body. The name is kept for source compatibility
 * with integrations that used the former 3+2 implementation.
 */
export function makeQueueCountersBlockBodies(counts: QueueStatusCounts): Array<Record<string, unknown>> {
  return [makeQueueDashboardCalloutBody(counts)];
}

function blockText(block: unknown, type: "callout"): string {
  if (!block || typeof block !== "object") return "";
  const value = (block as Record<string, unknown>)[type];
  if (!value || typeof value !== "object") return "";
  const richText = (value as { rich_text?: unknown }).rich_text;
  if (!Array.isArray(richText)) return "";
  return richText
    .map((item) => item && typeof item === "object" && typeof (item as { plain_text?: unknown }).plain_text === "string"
      ? (item as { plain_text: string }).plain_text
      : item && typeof item === "object" && (item as { text?: unknown }).text && typeof ((item as { text: { content?: unknown } }).text.content) === "string"
        ? (item as { text: { content: string } }).text.content
        : "")
    .join("");
}

/** Recognizes the old, single wide callout so it can be migrated in place. */
export function isQueueCountersBlock(block: unknown): boolean {
  const text = blockText(block, "callout");
  return text.startsWith("Agent pracuje: ")
    && text.includes("Kod gotowy: ")
    && text.includes("Odpowiedź gotowa: ")
    && text.includes("Czeka na mnie: ")
    && text.includes("Zablokowane: ");
}

export function isQueueCounterTileBlock(block: unknown, status: QueueStatus): boolean {
  const tile = QUEUE_COUNTER_TILES.find((candidate) => candidate.status === status);
  if (!tile) return false;
  const text = blockText(block, "callout");
  const [firstLine, secondLine] = text.split("\n", 2);
  if (!firstLine || !secondLine) return false;

  const legacyLabels: Partial<Record<QueueStatus, string>> = {
    "Agent pracuje": "Pracuje",
    "Odpowiedź gotowa": "Odpowiedź",
    "Czeka na mnie": "Czeka",
    Zablokowane: "Blokada",
  };
  return /^\d+$/.test(firstLine)
    && (secondLine === tile.status
      || secondLine === legacyLabels[status]
      || secondLine === `${tile.icon} ${tile.status}`);
}

/** Recognizes the current single dashboard callout, not one of the old tiles. */
export function isQueueDashboardCalloutBlock(block: unknown): boolean {
  return isQueueCounterTileBlock(block, "Agent pracuje");
}

export function makeCreateBody(payload: QueuePayload, dataSourceId: string): Record<string, unknown> {
  return {
    parent: { data_source_id: dataSourceId },
    properties: notionProperties(payload, true),
    markdown: buildMarkdown(payload),
  };
}

export function makeUpdatePropertiesBody(payload: QueuePayload, options: { unpark?: boolean } = {}): Record<string, unknown> {
  const properties = notionProperties(payload, false);
  if (options.unpark) properties.Zaparkowane = { checkbox: false };
  return { properties };
}

export function makeUpdateTitleBody(title: string): Record<string, unknown> {
  return {
    properties: {
      Nazwa: { title: [{ type: "text", text: { content: canonicalTitleFromInput(title) ?? "Sesja Pi" } }] },
    },
  };
}

export function makeMarkdownUpdateBody(payload: QueuePayload): Record<string, unknown> {
  return { type: "replace_content", replace_content: { new_str: buildMarkdown(payload) } };
}

export function makeDryRunFixture(payload: QueuePayload): { pageId: string; payload: QueuePayload } {
  return { pageId: "dry-run-page", payload };
}

export function safeMode(value: string | undefined, hasCredentials: boolean): QueueMode {
  if (value === "off") return "off";
  if (value === "dry-run") return "dry-run";
  if (hasCredentials && (value === undefined || value === "live")) return "live";
  return "off";
}

export function formatError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export const queueLimits = LIMITS;
