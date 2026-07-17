import { describe, expect, it, vi } from "vitest";
import { resolveNotionToken } from "../src/queue-config.js";

describe("Notion token resolution", () => {
  it("prefers the environment token without reading Keychain", async () => {
    const readKeychainToken = vi.fn(async () => "keychain-token");

    await expect(resolveNotionToken({
      envToken: "  env-token  ",
      platform: "darwin",
      readKeychainToken,
    })).resolves.toEqual({ token: "env-token", source: "env" });
    expect(readKeychainToken).not.toHaveBeenCalled();
  });

  it("falls back to macOS Keychain when the process was started without the env token", async () => {
    await expect(resolveNotionToken({
      envToken: "",
      platform: "darwin",
      readKeychainToken: async () => "  keychain-token  ",
    })).resolves.toEqual({ token: "keychain-token", source: "keychain" });
  });

  it("does not try macOS Keychain on other platforms", async () => {
    const readKeychainToken = vi.fn(async () => "keychain-token");

    await expect(resolveNotionToken({
      envToken: "",
      platform: "linux",
      readKeychainToken,
    })).resolves.toEqual({ source: "missing" });
    expect(readKeychainToken).not.toHaveBeenCalled();
  });
});
