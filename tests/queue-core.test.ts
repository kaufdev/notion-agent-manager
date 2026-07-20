import { describe, expect, it } from "vitest";
import {
  buildMarkdown,
  buildPayload,
  countActiveQueueStatuses,
  fallbackHandoff,
  formatQueueStatusCounters,
  finalizeCanonicalTitle,
  handoffForUserQuestion,
  isQueueSessionEligible,
  isSubagentSession,
  makeCreateBody,
  makeMarkdownUpdateBody,
  makeQueryBody,
  makeQueueCountersBlockBodies,
  makeUpdatePropertiesBody,
  migrateCanonicalTitle,
  normalizeHandoff,
  queueLimits,
  titleForInitialPayload,
  withCanonicalTitle,
  workingPayloadAfterUserQuestion,
} from "../src/queue-core.js";

const base = {
  title: "  Naprawić **import** CSV  ",
  shortContext: "Import CSV",
  expandedContext: "Pierwsze zdanie. Drugie zdanie! Trzecie zdanie? Czwarte zdanie.",
  topics: ["**Walidacja**", "Migracja\nplików", "Walidacja", ...Array.from({ length: 60 }, (_, i) => `Temat ${i}`)],
  checkpoint: "  Zakończono analizę. ",
  needsFromUser: "Wybierz wariant.",
  waitingStatus: "Czeka na mnie" as const,
};

 describe("session eligibility", () => {
  it("accepts persisted main sessions but rejects subagent sessions", () => {
    expect(isQueueSessionEligible(true)).toBe(true);
    expect(isQueueSessionEligible(false)).toBe(false);
    expect(isQueueSessionEligible(true, true)).toBe(false);
  });

  it("detects the pi-subagents child-session marker", () => {
    expect(isSubagentSession([
      { type: "session" },
      { type: "custom", customType: "subagent-session", data: { agent: "reviewer" } },
    ])).toBe(true);
    expect(isSubagentSession([
      { type: "custom", customType: "subagent-child" },
    ])).toBe(false);
    expect(isSubagentSession([])).toBe(false);
  });
});

describe("handoff normalization", () => {
  it("normalizes status, short context, sentences, and topics", () => {
    const result = normalizeHandoff(base);
    expect(result.title).toBe("Naprawić **import** CSV");
    expect(result.shortContext.split(/\s+/)).toHaveLength(3);
    expect(result.expandedContext).toBe("Pierwsze zdanie. Drugie zdanie! Trzecie zdanie?");
    expect(result.topics).toHaveLength(50);
    expect(result.topics[0]).toBe("Walidacja");
    expect(result.waitingStatus).toBe("Czeka na mnie");
  });

  it("falls back to Odpowiedź gotowa and bounded values", () => {
    const result = normalizeHandoff({ ...base, title: "", shortContext: "", waitingStatus: "invalid" as never, checkpoint: "", needsFromUser: "" });
    expect(result.waitingStatus).toBe("Odpowiedź gotowa");
    expect(result.title).toBe("Sesja Pi");
    expect(result.checkpoint).toBeTruthy();
    expect(result.needsFromUser).toBeTruthy();
    expect(result.shortContext.split(/\s+/).length).toBeGreaterThanOrEqual(3);
  });

  it.each(["Kod gotowy", "Odpowiedź gotowa"] as const)("accepts the new ready status %s", (waitingStatus) => {
    expect(normalizeHandoff({ ...base, waitingStatus }).waitingStatus).toBe(waitingStatus);
  });
});

describe("canonical session title", () => {
  it("finalizes the first semantic handoff title", () => {
    const result = finalizeCanonicalTitle(
      { canonicalTitle: "Tymczasowy tytuł promptu", titleFinalized: false },
      "Ustabilizować tytuł sesji agentów",
    );
    expect(result).toMatchObject({
      canonicalTitle: "Ustabilizować tytuł sesji agentów",
      titleFinalized: true,
      finalizedNow: true,
    });
  });

  it("ignores a later proposed title", () => {
    const result = finalizeCanonicalTitle(
      { canonicalTitle: "Ustabilizować tytuł sesji agentów", titleFinalized: true },
      "Najnowszy drobny follow-up",
    );
    expect(result.canonicalTitle).toBe("Ustabilizować tytuł sesji agentów");
    expect(withCanonicalTitle({ title: "Najnowszy drobny follow-up", checkpoint: "Gotowe" }, result.canonicalTitle!)).toEqual({
      title: "Ustabilizować tytuł sesji agentów",
      checkpoint: "Gotowe",
    });
  });

  it("respects a manually finalized title", () => {
    const manual = "Ręcznie ustawiony cel sesji";
    const result = finalizeCanonicalTitle(
      { canonicalTitle: manual, titleFinalized: true },
      "Tytuł zaproponowany przez model",
    );
    expect(result.canonicalTitle).toBe(manual);
    expect(result.finalizedNow).toBe(false);
  });

  it("keeps the canonical title in the next round initial payload", () => {
    expect(titleForInitialPayload("Stały główny cel sesji", "Zupełnie inny tekst follow-upu"))
      .toBe("Stały główny cel sesji");
  });

  it("migrates an old session from Pi name, then handoff and payload", () => {
    expect(migrateCanonicalTitle({
      hasPersistedState: true,
      hasTitleLifecycleState: false,
      sessionName: "Nazwa istniejącej sesji Pi",
      lastHandoffTitle: "Starszy handoff",
      lastPayloadTitle: "Starszy payload",
    })).toEqual({ canonicalTitle: "Nazwa istniejącej sesji Pi", titleFinalized: true });

    expect(migrateCanonicalTitle({
      hasPersistedState: true,
      hasTitleLifecycleState: false,
      lastHandoffTitle: "Tytuł starego handoffu",
      lastPayloadTitle: "Tytuł starego payloadu",
    })).toEqual({ canonicalTitle: "Tytuł starego handoffu", titleFinalized: true });
  });
});

describe("interactive user question", () => {
  it("marks the card as waiting and extracts question titles", () => {
    const result = handoffForUserQuestion({
      questions: [
        {
          header: "Treść listu",
          question: "Co ma zawierać list do Romea?",
          options: [{ label: "Romantyczny", description: "List o uczuciach." }],
        },
      ],
    }, "List do Romea");

    expect(result.waitingStatus).toBe("Czeka na mnie");
    expect(result.topics).toEqual(["Treść listu"]);
    expect(result.needsFromUser).toBe("Co ma zawierać list do Romea?");
  });

  it("returns to working after the user submits an answer", () => {
    const waiting = buildPayload(handoffForUserQuestion({
      questions: [{ header: "Treść", question: "Jaki ton wybrać?" }],
    }, "List do Romea"), "session-1", "/repo", "2026-07-16T12:00:00.000Z");
    const working = workingPayloadAfterUserQuestion(waiting, "2026-07-16T12:01:00.000Z");

    expect(working.waitingStatus).toBe("Agent pracuje");
    expect(working.title).toBe(waiting.title);
    expect(working.date).toBe("2026-07-16T12:01:00.000Z");
  });
});

describe("fallback parser", () => {
  it("extracts markdown headings and structured lines without full answer", () => {
    const result = fallbackHandoff(`# Naprawić import CSV

Agent sprawdził zgodność starego formatu. Wynik jest gotowy.

## Walidacja nagłówków
- **Migracja plików**
- Testy integracyjne

Checkpoint: Review zakończone.
Potrzebuje ode mnie: akceptacji zmian.`);
    expect(result.title).toBe("Naprawić import CSV");
    expect(result.topics).toEqual(expect.arrayContaining(["Walidacja nagłówków", "Migracja plików", "Testy integracyjne"]));
    expect(result.checkpoint).toBe("Review zakończone.");
    expect(result.needsFromUser).toBe("akceptacji zmian.");
    expect(result.waitingStatus).toBe("Odpowiedź gotowa");
  });
});

describe("queue counters", () => {
  it("counts only open pages with known queue statuses", () => {
    expect(countActiveQueueStatuses([
      { properties: { Zamknięte: { checkbox: false }, Status: { status: { name: "Agent pracuje" } } } },
      { properties: { Zamknięte: { checkbox: false }, Status: { status: { name: "Kod gotowy" } } } },
      { properties: { Zamknięte: { checkbox: true }, Status: { status: { name: "Kod gotowy" } } } },
      { properties: { Zamknięte: { checkbox: false }, Zaparkowane: { checkbox: true }, Status: { status: { name: "Agent pracuje" } } } },
      { properties: { Zamknięte: { checkbox: false }, Status: { status: { name: "Nieznany" } } } },
      { properties: { Status: { status: { name: "Odpowiedź gotowa" } } } },
    ])).toEqual({
      "Agent pracuje": 1,
      "Kod gotowy": 1,
      "Odpowiedź gotowa": 0,
      "Czeka na mnie": 0,
      "Zablokowane": 0,
    });
  });

  it("formats legacy counters in stable callout order", () => {
    expect(formatQueueStatusCounters({
      "Agent pracuje": 1,
      "Kod gotowy": 2,
      "Odpowiedź gotowa": 3,
      "Czeka na mnie": 4,
      "Zablokowane": 5,
    })).toBe("Agent pracuje: 1  |  Kod gotowy: 2  |  Odpowiedź gotowa: 3  |  Czeka na mnie: 4  |  Zablokowane: 5");
  });

  it("builds exactly one Agent pracuje callout", () => {
    const bodies = makeQueueCountersBlockBodies({
      "Agent pracuje": 1,
      "Kod gotowy": 2,
      "Odpowiedź gotowa": 3,
      "Czeka na mnie": 4,
      "Zablokowane": 5,
    });

    expect(bodies).toHaveLength(1);
    expect(bodies[0]).toMatchObject({
      type: "callout",
      callout: {
        rich_text: [
          { text: { content: "1" }, annotations: { bold: true } },
          { text: { content: "\nAgent pracuje" } },
        ],
        icon: { type: "emoji", emoji: "⚡" },
        color: "yellow_background",
      },
    });
  });
});

describe("Notion payload", () => {
  it("uses only managed properties on update and keeps user properties out", () => {
    const payload = buildPayload(base, "session-1", "/repo", "2026-07-16T12:00:00.000Z");
    const create = makeCreateBody(payload, "data-source-1");
    const update = makeUpdatePropertiesBody(payload);
    expect(create.parent).toEqual({ data_source_id: "data-source-1" });
    expect(create.properties).toHaveProperty("Priorytet");
    expect(create.properties).toHaveProperty("Zamknięte");
    expect(create.properties).toHaveProperty("Zaparkowane");
    expect(update.properties).not.toHaveProperty("Priorytet");
    expect(update.properties).not.toHaveProperty("Zamknięte");
    expect(update.properties).not.toHaveProperty("Zaparkowane");
    expect(makeUpdatePropertiesBody(payload, { unpark: true }).properties).toMatchObject({ Zaparkowane: { checkbox: false } });
    expect(makeMarkdownUpdateBody(payload)).toEqual({
      type: "replace_content",
      replace_content: { new_str: expect.any(String) },
    });
    expect(makeQueryBody("session-1")).toEqual(expect.objectContaining({ filter: { property: "Pi Session ID", rich_text: { equals: "session-1" } } }));
  });

  it("keeps the page markdown sections including the original request", () => {
    const markdown = buildMarkdown({ ...normalizeHandoff(base), userPrompt: "Dodaj sekcję z moją poprzednią prośbą." });
    expect(markdown.match(/^## .+$/gm)).toEqual([
      "## O co poprosiłem",
      "## Kontekst odpowiedzi",
      "## Zakres odpowiedzi",
      "## Checkpoint",
      "## Potrzebuje ode mnie",
    ]);
    expect(markdown).toContain("Dodaj sekcję z moją poprzednią prośbą\\.");
    expect(markdown).not.toContain("Rekomendacja");
  });

  it("honors all safety limits", () => {
    const payload = buildPayload({ ...base, title: "x".repeat(5000), expandedContext: "x".repeat(5000), checkpoint: "x".repeat(5000), needsFromUser: "x".repeat(5000) }, "s".repeat(500), "p".repeat(500));
    expect(payload.title.length).toBeLessThanOrEqual(queueLimits.title);
    expect(payload.expandedContext.length).toBeLessThanOrEqual(queueLimits.expandedContext);
    expect(payload.checkpoint.length).toBeLessThanOrEqual(queueLimits.checkpoint);
    expect(payload.needsFromUser.length).toBeLessThanOrEqual(queueLimits.needsFromUser);
    expect(payload.sessionId.length).toBeLessThanOrEqual(queueLimits.sessionId);
  });
});
