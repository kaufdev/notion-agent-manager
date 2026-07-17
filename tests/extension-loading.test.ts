import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { afterEach, describe, expect, it, vi } from "vitest";
import agentQueueExtension from "../extensions/agent-queue.js";

describe("extension loading", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("uses only registration methods before the runtime is initialized", async () => {
    vi.stubEnv("AGENT_QUEUE_NOTION_API_KEY", "test-token");
    vi.stubEnv("AGENT_QUEUE_MODE", "off");
    const actionCalls: string[] = [];
    const registrationMethods = new Set(["on", "registerTool", "registerCommand"]);
    const pi = new Proxy<Record<string, unknown>>({}, {
      get: (_target, property) => {
        const method = String(property);
        if (registrationMethods.has(method)) return vi.fn();
        return () => {
          actionCalls.push(method);
          throw new Error(`Action method ${method} called during extension loading`);
        };
      },
    }) as unknown as ExtensionAPI;

    await expect(agentQueueExtension(pi)).resolves.toBeUndefined();
    expect(actionCalls).toEqual([]);
  });
});
