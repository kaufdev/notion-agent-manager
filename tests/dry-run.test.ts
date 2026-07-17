import { describe, expect, it } from "vitest";
import { buildPayload, makeDryRunFixture } from "../src/queue-core.js";

describe("dry-run fixture", () => {
  it("contains only the compact payload and a local placeholder page", () => {
    const payload = buildPayload({
      title: "Test dry run",
      shortContext: "Sprawdzenie fixture testu",
      expandedContext: "To jest lokalny test dry-run.",
      topics: ["Payload Notion"],
      checkpoint: "Fixture gotowy.",
      needsFromUser: "Nic.",
      waitingStatus: "Kod gotowy",
    }, "session-fixture", "/tmp/project", "2026-07-16T00:00:00.000Z");
    const fixture = makeDryRunFixture(payload);
    expect(fixture.pageId).toBe("dry-run-page");
    expect(fixture.payload.sessionId).toBe("session-fixture");
    expect(JSON.stringify(fixture)).not.toContain("toolResult");
    expect(JSON.stringify(fixture)).not.toContain("AGENT_QUEUE_NOTION_API_KEY");
  });
});
