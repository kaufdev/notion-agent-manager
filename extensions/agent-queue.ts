import { mkdir, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { StringEnum } from "@earendil-works/pi-ai";
import { Type, type Static } from "typebox";
import { DEFAULT_KEYCHAIN_SERVICE, resolveNotionToken, type TokenSource } from "../src/queue-config.js";
import {
  DEFAULT_DATA_SOURCE_ID,
  buildPayload,
  canonicalTitleFromInput,
  fallbackHandoff,
  finalizeCanonicalTitle,
  formatError,
  handoffForUserQuestion,
  makeDryRunFixture,
  migrateCanonicalTitle,
  normalizeHandoff,
  safeMode,
  isQueueSessionEligible,
  isSubagentSession,
  shouldActivateQueueTool,
  titleForInitialPayload,
  withCanonicalTitle,
  workingPayloadAfterUserQuestion,
  type HandoffInput,
  type NormalizedHandoff,
  type QueueMode,
  type QueuePayload,
  type SyncStatus,
} from "../src/queue-core.js";
import { NotionClient } from "../src/notion-client.js";

const STATE_ENTRY = "agent-queue-state";
const TOOL_NAME = "queue_handoff";
const waitingStatusSchema = StringEnum(["Czeka na mnie", "Zablokowane", "Kod gotowy", "Odpowiedź gotowa"] as const, {
  description: "Status po rundzie: Czeka na mnie, gdy agent potrzebuje decyzji, danych lub odpowiedzi użytkownika; Zablokowane przy braku dostępu lub zależności zewnętrznej; Kod gotowy, gdy rezultatem są utworzone lub zmienione pliki; Odpowiedź gotowa dla researchu, analizy, planu, review albo wyjaśnienia bez zmian plików. Czeka na mnie i Zablokowane mają pierwszeństwo przed statusami gotowości.",
});

const handoffSchema = Type.Object(
  {
    title: Type.String({ minLength: 1, maxLength: 200, description: "Stabilny tytuł głównego celu całej sesji, najlepiej 3–10 słów; nie opisuj tylko najnowszej wiadomości." }),
    shortContext: Type.String({ minLength: 1, maxLength: 140, description: "3–7 słów opisujących najnowszą odpowiedź." }),
    expandedContext: Type.String({ minLength: 1, maxLength: 1800, description: "1–3 zdania skondensowanego kontekstu." }),
    topics: Type.Array(Type.String({ minLength: 1, maxLength: 120 }), {
      maxItems: 50,
      description: "Same krótkie tytuły pytań, wątków lub punktów odpowiedzi; maksymalnie 50.",
    }),
    checkpoint: Type.String({ minLength: 1, maxLength: 500, description: "Jedno krótkie zdanie: co zostało zrobione." }),
    needsFromUser: Type.String({ minLength: 1, maxLength: 1000, description: "Jedno konkretne działanie lub informacja potrzebna od użytkownika; dla Kod gotowy i Odpowiedź gotowa opisz odpowiednio review/test albo przeczytanie wyniku, nie jako warunek kontynuacji agenta." }),
    waitingStatus: waitingStatusSchema,
  },
  { additionalProperties: false },
);

type HandoffToolInput = Static<typeof handoffSchema>;

interface PersistedState {
  notionPageId?: string;
  lastPayload?: QueuePayload;
  lastHandoff?: NormalizedHandoff;
  canonicalTitle?: string;
  titleFinalized?: boolean;
}

interface RestoredState extends PersistedState {
  hasPersistedState: boolean;
  hasTitleLifecycleState: boolean;
}

interface QueueConfig {
  token?: string;
  tokenSource: TokenSource;
  dataSourceId: string;
  dataSourceFromEnv: boolean;
  queuePageId?: string;
  countersBlockId?: string;
  counterRefreshIntervalMs: number;
  mode: QueueMode;
  dryRunFile: string;
}

interface RuntimeState extends PersistedState {
  titleFinalized: boolean;
  /** Set from session persistence and subagent metadata at session_start. */
  sessionEligible: boolean;
  mode: QueueMode;
  syncStatus: SyncStatus;
  lastError?: string;
  pendingPrompt?: string;
  roundActive: boolean;
  roundHandoff?: NormalizedHandoff;
}

async function readConfig(): Promise<QueueConfig> {
  const { token, source: tokenSource } = await resolveNotionToken();
  const dataSourceId = process.env.AGENT_QUEUE_NOTION_DATA_SOURCE_ID?.trim() || DEFAULT_DATA_SOURCE_ID;
  const dataSourceFromEnv = Boolean(process.env.AGENT_QUEUE_NOTION_DATA_SOURCE_ID?.trim());
  const queuePageId = process.env.AGENT_QUEUE_NOTION_QUEUE_PAGE_ID?.trim() || undefined;
  const countersBlockId = process.env.AGENT_QUEUE_NOTION_COUNTERS_BLOCK_ID?.trim() || undefined;
  const configuredInterval = Number.parseInt(process.env.AGENT_QUEUE_NOTION_COUNTERS_INTERVAL_MS ?? "60000", 10);
  return {
    token,
    tokenSource,
    dataSourceId,
    dataSourceFromEnv,
    queuePageId,
    countersBlockId,
    counterRefreshIntervalMs: Number.isFinite(configuredInterval) && configuredInterval > 0 ? configuredInterval : 0,
    mode: safeMode(process.env.AGENT_QUEUE_MODE, Boolean(token && dataSourceId)),
    dryRunFile: process.env.AGENT_QUEUE_DRY_RUN_FILE?.trim() || join(homedir(), ".pi", "agent-queue", "last-payload.json"),
  };
}

let activeContext: ExtensionContext | undefined;

function notify(ctx: ExtensionContext, message: string, level: "info" | "warning" | "error" = "info"): void {
  // Async work from the previous extension instance may finish after /reload.
  // Its context is invalid and must never call the new runner's UI methods.
  if (!activeContext || activeContext !== ctx) return;
  ctx.ui.notify(message, level);
}

function setStatus(ctx: ExtensionContext, state: RuntimeState): void {
  if (!activeContext || activeContext !== ctx) return;
  const value = !state.sessionEligible || state.mode === "off"
    ? "off"
    : state.syncStatus === "error"
      ? `error${state.lastError ? `: ${state.lastError.slice(0, 42)}` : ""}`
      : state.syncStatus;
  ctx.ui.setStatus("agent-queue", `queue ${value}`);
}

function currentBranchState(ctx: ExtensionContext): RestoredState {
  const entries = ctx.sessionManager.getBranch();
  let restored: RestoredState = { hasPersistedState: false, hasTitleLifecycleState: false };
  for (const entry of entries) {
    if (entry.type !== "custom" || entry.customType !== STATE_ENTRY || !entry.data || typeof entry.data !== "object") continue;
    const data = entry.data as PersistedState;
    const hasCanonicalTitle = Object.prototype.hasOwnProperty.call(data, "canonicalTitle");
    const hasTitleFinalized = Object.prototype.hasOwnProperty.call(data, "titleFinalized");
    restored = {
      notionPageId: typeof data.notionPageId === "string" ? data.notionPageId : restored.notionPageId,
      lastPayload: data.lastPayload ?? restored.lastPayload,
      lastHandoff: data.lastHandoff ?? restored.lastHandoff,
      canonicalTitle: hasCanonicalTitle
        ? canonicalTitleFromInput(data.canonicalTitle)
        : restored.canonicalTitle,
      titleFinalized: hasTitleFinalized
        ? data.titleFinalized === true
        : restored.titleFinalized,
      hasPersistedState: true,
      hasTitleLifecycleState: restored.hasTitleLifecycleState || hasCanonicalTitle || hasTitleFinalized,
    };
  }
  return restored;
}

function textFromContent(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .filter((block): block is { type: "text"; text: string } => Boolean(block) && typeof block === "object" && (block as { type?: unknown }).type === "text" && typeof (block as { text?: unknown }).text === "string")
    .map((block) => block.text)
    .join("\n")
    .trim();
}

function finalAssistantMarkdown(ctx: ExtensionContext): string {
  for (const entry of [...ctx.sessionManager.getBranch()].reverse()) {
    if (entry.type !== "message" || entry.message.role !== "assistant") continue;
    const text = textFromContent(entry.message.content);
    if (text) return text;
  }
  return "";
}

function initialPayload(ctx: ExtensionContext, prompt: string, canonicalTitle?: string): QueuePayload {
  const payload = buildPayload(
    {
      title: titleForInitialPayload(canonicalTitle, prompt),
      shortContext: "Agent rozpoczyna pracę",
      expandedContext: "Agent rozpoczął bieżącą rundę pracy.",
      topics: [],
      checkpoint: "Runda pracy rozpoczęta.",
      needsFromUser: "Agent pracuje; oczekiwanie na zakończenie rundy.",
      waitingStatus: "Odpowiedź gotowa",
    },
    ctx.sessionManager.getSessionId(),
    ctx.cwd,
    new Date().toISOString(),
    prompt,
  );
  return { ...payload, waitingStatus: "Agent pracuje" };
}

async function saveDryRun(filePath: string, payload: QueuePayload): Promise<void> {
  const expanded = filePath.startsWith("~/") ? join(homedir(), filePath.slice(2)) : filePath;
  await mkdir(dirname(expanded), { recursive: true });
  await writeFile(expanded, `${JSON.stringify(makeDryRunFixture(payload), null, 2)}\n`, "utf8");
}

function persistedData(state: RuntimeState): PersistedState {
  return {
    notionPageId: state.notionPageId,
    lastPayload: state.lastPayload,
    lastHandoff: state.lastHandoff,
    canonicalTitle: state.canonicalTitle,
    titleFinalized: state.titleFinalized,
  };
}

function createPromiseQueue(): <T>(task: () => Promise<T>) => Promise<T> {
  let tail: Promise<unknown> = Promise.resolve();
  return <T>(task: () => Promise<T>): Promise<T> => {
    const current = tail.then(task, task);
    tail = current.then(() => undefined, () => undefined);
    return current;
  };
}

export default async function agentQueueExtension(pi: ExtensionAPI): Promise<void> {
  const config = await readConfig();
  const state: RuntimeState = {
    titleFinalized: false,
    sessionEligible: false,
    mode: config.mode,
    syncStatus: "synced",
    roundActive: false,
  };
  const notion = config.token ? new NotionClient({ token: config.token, dataSourceId: config.dataSourceId }) : undefined;
  const runSerial = createPromiseQueue();
  const interactiveQuestionCalls = new Set<string>();
  let counterRefreshTimer: ReturnType<typeof setInterval> | undefined;
  let counterContext: ExtensionContext | undefined;

  async function refreshCounters(): Promise<void> {
    if (!state.sessionEligible || state.mode !== "live" || !notion) return;
    // The queue page is discovered by title unless an explicit page override is set.
    // NotionClient also migrates legacy dashboards before updating the single callout.
    await notion.updateQueueCounters(config.queuePageId, config.countersBlockId);
  }

  const stopCounterRefresh = (): void => {
    if (counterRefreshTimer) clearInterval(counterRefreshTimer);
    counterRefreshTimer = undefined;
    counterContext = undefined;
  };

  const startCounterRefresh = (ctx: ExtensionContext): void => {
    stopCounterRefresh();
    if (!state.sessionEligible || state.mode !== "live" || !notion || config.counterRefreshIntervalMs <= 0) return;
    counterContext = ctx;
    counterRefreshTimer = setInterval(() => {
      if (!counterContext || !state.sessionEligible || state.mode !== "live") return;
      void runSerial(refreshCounters).catch((error) => {
        notify(counterContext as ExtensionContext, `Agent Queue: nie udało się odświeżyć liczników: ${formatError(error).slice(0, 160)}`, "warning");
      });
    }, config.counterRefreshIntervalMs);
    counterRefreshTimer.unref?.();
  };

  const updateUi = (ctx: ExtensionContext): void => setStatus(ctx, state);
  const persist = (): void => {
    if (!state.sessionEligible) return;
    pi.appendEntry(STATE_ENTRY, persistedData(state));
  };
  const restore = (ctx: ExtensionContext): void => {
    if (!state.sessionEligible) return;
    const restored = currentBranchState(ctx);
    const titleState = migrateCanonicalTitle({
      canonicalTitle: restored.canonicalTitle,
      titleFinalized: restored.titleFinalized,
      hasPersistedState: restored.hasPersistedState,
      hasTitleLifecycleState: restored.hasTitleLifecycleState,
      sessionName: pi.getSessionName(),
      lastHandoffTitle: restored.lastHandoff?.title,
      lastPayloadTitle: restored.lastPayload?.title,
    });
    state.notionPageId = restored.notionPageId;
    state.lastPayload = restored.lastPayload && titleState.canonicalTitle
      ? withCanonicalTitle(restored.lastPayload, titleState.canonicalTitle)
      : restored.lastPayload;
    state.lastHandoff = restored.lastHandoff && titleState.canonicalTitle
      ? withCanonicalTitle(restored.lastHandoff, titleState.canonicalTitle)
      : restored.lastHandoff;
    state.canonicalTitle = titleState.canonicalTitle;
    state.titleFinalized = titleState.titleFinalized;
    if (!restored.hasTitleLifecycleState && (restored.hasPersistedState || titleState.canonicalTitle)) persist();
  };
  const setQueueToolEnabled = (enabled: boolean): void => {
    const active = pi.getActiveTools();
    const shouldBeActive = enabled && shouldActivateQueueTool(state.sessionEligible, state.mode);
    const isActive = active.includes(TOOL_NAME);
    if (shouldBeActive && !isActive) pi.setActiveTools([...active, TOOL_NAME]);
    if (!shouldBeActive && isActive) pi.setActiveTools(active.filter((name) => name !== TOOL_NAME));
  };

  async function reportFailure(ctx: ExtensionContext, error: unknown): Promise<void> {
    if (!state.sessionEligible) return;
    state.syncStatus = "error";
    state.lastError = formatError(error).replaceAll(config.token ?? "\u0000", "[redacted]");
    updateUi(ctx);
    notify(ctx, `Agent Queue: ${state.lastError.slice(0, 180)}`, "error");
  }

  async function ensurePage(ctx: ExtensionContext, payload: QueuePayload, options: { unpark?: boolean } = {}): Promise<void> {
    if (!state.sessionEligible) return;
    if (state.mode === "dry-run") {
      if (!state.notionPageId) state.notionPageId = "dry-run-page";
      await saveDryRun(config.dryRunFile, payload);
      state.lastPayload = payload;
      state.syncStatus = "synced";
      persist();
      updateUi(ctx);
      return;
    }
    if (!notion) throw new Error("Brak tokenu AGENT_QUEUE_NOTION_API_KEY; tryb live jest niedostępny.");

    if (!state.notionPageId) {
      state.notionPageId = await notion.findPageBySessionId(payload.sessionId);
      if (state.notionPageId) persist();
    }
    if (!state.notionPageId) {
      state.notionPageId = await notion.createPage(payload);
      persist();
    } else {
      await notion.updateProperties(state.notionPageId, payload, options);
    }
    await refreshCounters();
    state.lastPayload = payload;
    state.syncStatus = "synced";
    state.lastError = undefined;
    persist();
    updateUi(ctx);
  }

  async function syncFinal(ctx: ExtensionContext): Promise<void> {
    if (!state.sessionEligible) return;
    const fallback = fallbackHandoff(finalAssistantMarkdown(ctx));
    const semanticHandoff = state.roundHandoff;
    let handoff = semanticHandoff ?? fallback;

    if (semanticHandoff) {
      const titleResolution = finalizeCanonicalTitle(
        { canonicalTitle: state.canonicalTitle, titleFinalized: state.titleFinalized },
        semanticHandoff.title,
        pi.getSessionName(),
      );
      state.canonicalTitle = titleResolution.canonicalTitle;
      state.titleFinalized = titleResolution.titleFinalized;
      if (titleResolution.finalizedNow && !titleResolution.usedExistingSessionName) {
        pi.setSessionName(titleResolution.canonicalTitle ?? "Sesja Pi");
      }
    }

    const stableTitle = state.canonicalTitle ?? titleForInitialPayload(undefined, handoff.title);
    state.canonicalTitle ??= stableTitle;
    handoff = withCanonicalTitle(handoff, stableTitle);
    const payload = buildPayload(
      handoff,
      ctx.sessionManager.getSessionId(),
      ctx.cwd,
      new Date().toISOString(),
      state.pendingPrompt ?? state.lastPayload?.userPrompt ?? "",
    );
    state.lastHandoff = handoff;
    state.syncStatus = "pending";
    persist();
    updateUi(ctx);

    if (state.mode === "dry-run") {
      state.notionPageId ??= "dry-run-page";
      await saveDryRun(config.dryRunFile, payload);
      state.lastPayload = payload;
      state.syncStatus = "synced";
      state.lastError = undefined;
      persist();
      updateUi(ctx);
      return;
    }
    if (!notion) throw new Error("Brak tokenu AGENT_QUEUE_NOTION_API_KEY; ustaw AGENT_QUEUE_MODE=live po konfiguracji.");
    if (!state.notionPageId) {
      state.notionPageId = await notion.findPageBySessionId(payload.sessionId);
      if (!state.notionPageId) state.notionPageId = await notion.createPage(payload);
      else await notion.updateProperties(state.notionPageId, payload);
    } else {
      await notion.updateProperties(state.notionPageId, payload);
    }
    await notion.updateMarkdown(state.notionPageId, payload);
    await refreshCounters();
    state.lastPayload = payload;
    state.syncStatus = "synced";
    state.lastError = undefined;
    persist();
    updateUi(ctx);
  }

  async function syncWaitingForUserQuestion(ctx: ExtensionContext, input: unknown): Promise<void> {
    if (!state.sessionEligible) return;
    const title = state.canonicalTitle ?? state.lastPayload?.title ?? titleForInitialPayload(undefined, state.pendingPrompt ?? "Sesja Pi");
    const handoff = handoffForUserQuestion(input, title);
    const payload = buildPayload(
      handoff,
      ctx.sessionManager.getSessionId(),
      ctx.cwd,
      new Date().toISOString(),
      state.pendingPrompt ?? state.lastPayload?.userPrompt ?? "",
    );
    state.syncStatus = "pending";
    updateUi(ctx);
    await ensurePage(ctx, payload);
  }

  async function syncWorkingAfterUserQuestion(ctx: ExtensionContext): Promise<void> {
    if (!state.sessionEligible || !state.lastPayload) return;
    state.syncStatus = "pending";
    updateUi(ctx);
    await ensurePage(ctx, workingPayloadAfterUserQuestion(state.lastPayload));
  }

  pi.registerTool({
    name: TOOL_NAME,
    label: "Queue Handoff",
    description: "Prepare a compact semantic handoff for the current Pi session. It only stores data in memory for this round; it never calls Notion and never terminates the agent.",
    promptSnippet: "Prepare a compact Notion queue handoff before the final answer",
    promptGuidelines: [
      "Use queue_handoff exactly once near the end of each substantive round, before the final answer.",
      "title must be a stable 3–10 word description of the main goal of the whole session, not a summary of the latest message. Keep the current step or round in shortContext and checkpoint.",
      "Classify waitingStatus with this precedence: use Zablokowane when missing access or an external dependency prevents continuation; otherwise use Czeka na mnie when a user decision, data, or answer is required for the agent to continue. These statuses take precedence even if files were already changed.",
      "When nothing blocks continuation and no user input is required, use Kod gotowy if this round created or modified files as its result and the user should review or test them. Use Odpowiedź gotowa for completed research, analysis, planning, review, or explanation when no files were modified.",
      "Do not classify ordinary reading, review, or testing of an already complete result as Czeka na mnie: those are Kod gotowy or Odpowiedź gotowa according to whether files changed.",
      "queue_handoff only stores the handoff for agent_settled; it does not update Notion and must not be followed by terminate or treated as the final answer.",
      "Do not include a Rekomendacja field and do not copy the full conversation or tool output into queue_handoff.",
    ],
    parameters: handoffSchema,
    executionMode: "sequential",
    async execute(_toolCallId, params: HandoffToolInput) {
      if (!state.sessionEligible || state.mode === "off") {
        return {
          content: [{ type: "text", text: "Queue Handoff jest wyłączony dla tej sesji." }],
          details: undefined,
        };
      }
      const handoff = normalizeHandoff(params as HandoffInput);
      state.roundHandoff = handoff;
      return {
        content: [{ type: "text", text: "Handoff zapisany w pamięci bieżącej rundy. Kontynuuj normalną odpowiedź; Notion zostanie zaktualizowany dopiero po agent_settled." }],
        details: { handoff },
      };
    },
  });

  pi.on("session_start", async (_event, ctx) => {
    activeContext = ctx;
    const sessionManager = ctx.sessionManager as typeof ctx.sessionManager & { isPersisted?: () => boolean };
    const isPersisted = sessionManager.isPersisted?.() === true;
    const isSubagent = isSubagentSession(ctx.sessionManager.getBranch());
    state.sessionEligible = isQueueSessionEligible(isPersisted, isSubagent);
    if (!state.sessionEligible) {
      stopCounterRefresh();
      state.notionPageId = undefined;
      state.lastPayload = undefined;
      state.lastHandoff = undefined;
      state.canonicalTitle = undefined;
      state.titleFinalized = false;
      state.syncStatus = "synced";
      state.lastError = undefined;
      state.pendingPrompt = undefined;
      state.roundActive = false;
      state.roundHandoff = undefined;
      interactiveQuestionCalls.clear();
      setQueueToolEnabled(false);
      updateUi(ctx);
      return;
    }
    restore(ctx);
    state.roundActive = false;
    state.roundHandoff = undefined;
    state.pendingPrompt = undefined;
    interactiveQuestionCalls.clear();
    setQueueToolEnabled(state.mode !== "off");
    updateUi(ctx);
    // Start only after session initialization. The guard in startCounterRefresh
    // keeps off/dry-run sessions completely local and timer-free.
    startCounterRefresh(ctx);
    if (state.sessionEligible && state.mode === "live" && notion) {
      void runSerial(refreshCounters).catch((error) => {
        notify(ctx, `Agent Queue: nie udało się zainicjalizować liczników: ${formatError(error).slice(0, 160)}`, "warning");
      });
    }
    if (process.env.AGENT_QUEUE_MODE === "live" && state.mode !== "live") {
      notify(ctx, `Agent Queue: tryb live wymaga AGENT_QUEUE_NOTION_API_KEY lub wpisu ${DEFAULT_KEYCHAIN_SERVICE} w macOS Keychain; pozostawiono tryb off.`, "warning");
    }
    if (state.mode !== "off" && !config.dataSourceFromEnv) {
      notify(ctx, `Agent Queue: używam domyślnego data source ID; ustaw AGENT_QUEUE_NOTION_DATA_SOURCE_ID, aby jawnie wskazać konfigurację.`, "warning");
    }
  });

  pi.on("session_tree", async (_event, ctx) => {
    if (!state.sessionEligible) {
      stopCounterRefresh();
      setQueueToolEnabled(false);
      updateUi(ctx);
      return;
    }
    restore(ctx);
    updateUi(ctx);
  });

  pi.on("session_shutdown", async (_event, ctx) => {
    if (activeContext === ctx) activeContext = undefined;
    stopCounterRefresh();
    state.sessionEligible = false;
    setQueueToolEnabled(false);
  });

  pi.on("before_agent_start", async (event, _ctx) => {
    if (!state.sessionEligible) return;
    if (event.prompt.trim() || event.images?.length) {
      state.pendingPrompt = event.prompt.trim() || "Wiadomość z załącznikiem";
    }
    if (state.mode === "off") return;
    return {
      systemPrompt: `${event.systemPrompt}\n\nPi Queue guidance: before your final response, call queue_handoff with the strict schema. title is a stable 3–10 word description of the main goal of the whole session, not the latest message; put the current round in shortContext and checkpoint. For waitingStatus, missing access/external dependencies => Zablokowane; required user decision/data/answer => Czeka na mnie; otherwise file creation/modification as the result => Kod gotowy; completed research/analysis/plan/review/explanation without file changes => Odpowiedź gotowa. Czeka na mnie and Zablokowane take precedence over ready statuses. The tool only records a handoff in this round; it does not write Notion or end the agent. Never add Rekomendacja, never include full tool output, and never use terminate for this handoff.`,
    };
  });

  pi.on("agent_start", async (_event, ctx) => {
    if (!state.sessionEligible || !state.pendingPrompt || state.mode === "off") return;
    if (!state.roundActive) state.roundHandoff = undefined;
    state.roundActive = true;
    state.syncStatus = "pending";
    updateUi(ctx);
    if (!state.canonicalTitle) {
      state.canonicalTitle = titleForInitialPayload(undefined, state.pendingPrompt);
      state.titleFinalized = false;
      persist();
    }
    const payload = initialPayload(ctx, state.pendingPrompt, state.canonicalTitle);
    try {
      await runSerial(() => ensurePage(ctx, payload, { unpark: true }));
    } catch (error) {
      await reportFailure(ctx, error);
    }
  });

  pi.on("tool_call", async (event, ctx) => {
    if (!state.sessionEligible || event.toolName !== "ask_user_question" || !state.roundActive || state.mode === "off") return;
    interactiveQuestionCalls.add(event.toolCallId);
    try {
      await runSerial(() => syncWaitingForUserQuestion(ctx, event.input));
    } catch (error) {
      await reportFailure(ctx, error);
    }
  });

  pi.on("tool_result", async (event, ctx) => {
    if (!state.sessionEligible || event.toolName !== "ask_user_question" || !interactiveQuestionCalls.delete(event.toolCallId) || state.mode === "off") return;
    try {
      await runSerial(() => syncWorkingAfterUserQuestion(ctx));
    } catch (error) {
      await reportFailure(ctx, error);
    }
  });

  pi.on("agent_settled", async (_event, ctx) => {
    if (!state.sessionEligible || !state.roundActive || state.mode === "off") return;
    try {
      await runSerial(() => syncFinal(ctx));
    } catch (error) {
      await reportFailure(ctx, error);
    } finally {
      state.roundActive = false;
      state.pendingPrompt = undefined;
      state.roundHandoff = undefined;
      interactiveQuestionCalls.clear();
    }
  });

  pi.registerCommand("queue-title", {
    description: "Show or set the stable session title (usage: /queue-title <new title>)",
    handler: async (args, ctx) => {
      if (!state.sessionEligible) {
        notify(ctx, "Agent Queue: ta sesja niepersistowana jest ignorowana.", "warning");
        return;
      }
      const rawTitle = args.trim();
      if (!rawTitle) {
        notify(ctx, `Agent Queue: ${state.canonicalTitle ?? "brak tytułu"}\nUżycie: /queue-title <nowy tytuł>`);
        return;
      }
      const title = canonicalTitleFromInput(rawTitle);
      if (!title) {
        notify(ctx, "Agent Queue: tytuł nie może być pusty.", "warning");
        return;
      }

      state.canonicalTitle = title;
      state.titleFinalized = true;
      if (state.lastPayload) state.lastPayload = withCanonicalTitle(state.lastPayload, title);
      if (state.lastHandoff) state.lastHandoff = withCanonicalTitle(state.lastHandoff, title);
      if (state.roundHandoff) state.roundHandoff = withCanonicalTitle(state.roundHandoff, title);
      pi.setSessionName(title);
      persist();

      try {
        if (state.mode === "dry-run") {
          if (state.lastPayload) await saveDryRun(config.dryRunFile, state.lastPayload);
        } else if (state.mode === "live" && notion) {
          state.syncStatus = "pending";
          updateUi(ctx);
          if (!state.notionPageId) {
            state.notionPageId = await runSerial(() => notion.findPageBySessionId(ctx.sessionManager.getSessionId()));
            if (state.notionPageId) persist();
          }
          if (state.notionPageId) {
            await runSerial(() => notion.updateTitle(state.notionPageId as string, title));
          }
        }
        state.syncStatus = "synced";
        state.lastError = undefined;
        persist();
        updateUi(ctx);
        const suffix = rawTitle === title ? "" : " (ograniczony do dozwolonej długości)";
        notify(ctx, `Agent Queue: ustawiono stały tytuł „${title}”${suffix}. Ta komenda nie tworzy karty.`);
      } catch (error) {
        await reportFailure(ctx, error);
      }
    },
  });

  pi.registerCommand("queue-status", {
    description: "Show Agent Queue mode, sync status, and Notion page ID",
    handler: async (_args, ctx) => {
      if (!state.sessionEligible) {
        notify(ctx, "Agent Queue: ta sesja niepersistowana jest ignorowana.", "warning");
        return;
      }
      const source = config.dataSourceFromEnv ? "env" : "default";
      notify(ctx, `Agent Queue\nrequested mode: ${process.env.AGENT_QUEUE_MODE ?? "(unset)"}\neffective mode: ${state.mode}\ntoken: ${config.token ? `present (${config.tokenSource})` : "missing"}\nsync: ${state.syncStatus}\npage: ${state.notionPageId ?? "(none)"}\ntitle: ${state.canonicalTitle ?? "(none)"}\ntitle finalized: ${state.titleFinalized ? "yes" : "no"}\ndata source: ${source}`);
    },
  });

  pi.registerCommand("queue-refresh", {
    description: "Refresh the Notion Agent pracuje dashboard callout now",
    handler: async (_args, ctx) => {
      if (!state.sessionEligible) {
        notify(ctx, "Agent Queue: ta sesja niepersistowana jest ignorowana.", "warning");
        return;
      }
      if (state.mode !== "live" || !notion) {
        notify(ctx, "Agent Queue: liczniki można odświeżyć tylko w trybie live.", "warning");
        return;
      }
      try {
        await runSerial(refreshCounters);
        notify(ctx, "Agent Queue: callout Agent pracuje został odświeżony.");
      } catch (error) {
        await reportFailure(ctx, error);
      }
    },
  });

  pi.registerCommand("queue-preview", {
    description: "Show the last compact queue handoff/payload",
    handler: async (_args, ctx) => {
      if (!state.sessionEligible) {
        notify(ctx, "Agent Queue: ta sesja niepersistowana jest ignorowana.", "warning");
        return;
      }
      const preview = state.lastPayload ?? state.lastHandoff;
      notify(ctx, preview
        ? JSON.stringify(preview, null, 2)
        : `Agent Queue: brak handoffu/payloadu. Stały tytuł: ${state.canonicalTitle ?? "(brak)"}.`);
    },
  });

  pi.registerCommand("queue-on", {
    description: "Enable live Agent Queue synchronization",
    handler: async (_args, ctx) => {
      if (!state.sessionEligible) {
        setQueueToolEnabled(false);
        stopCounterRefresh();
        notify(ctx, "Agent Queue: /queue-on nie działa dla sesji niepersistowanej.", "warning");
        return;
      }
      if (!config.token || !notion) {
        notify(ctx, `Agent Queue: nie można włączyć live bez AGENT_QUEUE_NOTION_API_KEY lub wpisu ${DEFAULT_KEYCHAIN_SERVICE} w macOS Keychain.`, "warning");
        return;
      }
      state.mode = "live";
      startCounterRefresh(ctx);
      state.lastError = undefined;
      state.syncStatus = "synced";
      setQueueToolEnabled(true);
      updateUi(ctx);
      notify(ctx, "Agent Queue: live włączony. Ta komenda nie tworzy karty.");
    },
  });

  pi.registerCommand("queue-off", {
    description: "Disable Agent Queue synchronization",
    handler: async (_args, ctx) => {
      state.mode = "off";
      stopCounterRefresh();
      state.syncStatus = "synced";
      setQueueToolEnabled(false);
      updateUi(ctx);
      notify(ctx, "Agent Queue: wyłączony. Ta komenda nie tworzy ani nie aktualizuje karty.");
    },
  });
}
