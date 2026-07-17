import { execFile } from "node:child_process";
import { userInfo } from "node:os";
import { promisify } from "node:util";

export const DEFAULT_KEYCHAIN_SERVICE = "pi-agent-queue-notion";

export type TokenSource = "env" | "keychain" | "missing";

export interface ResolvedNotionToken {
  token?: string;
  source: TokenSource;
}

interface ResolveNotionTokenOptions {
  envToken?: string;
  platform?: NodeJS.Platform;
  readKeychainToken?: () => Promise<string | undefined>;
}

const execFileAsync = promisify(execFile);

export async function readMacOSKeychainToken(): Promise<string | undefined> {
  try {
    const { stdout } = await execFileAsync(
      "/usr/bin/security",
      [
        "find-generic-password",
        "-a",
        userInfo().username,
        "-s",
        DEFAULT_KEYCHAIN_SERVICE,
        "-w",
      ],
      { encoding: "utf8", timeout: 5_000, maxBuffer: 16 * 1024 },
    );
    return stdout.trim() || undefined;
  } catch {
    return undefined;
  }
}

export async function resolveNotionToken(options: ResolveNotionTokenOptions = {}): Promise<ResolvedNotionToken> {
  const envToken = (options.envToken ?? process.env.AGENT_QUEUE_NOTION_API_KEY)?.trim();
  if (envToken) return { token: envToken, source: "env" };

  const platform = options.platform ?? process.platform;
  if (platform !== "darwin") return { source: "missing" };

  const keychainToken = (await (options.readKeychainToken ?? readMacOSKeychainToken)())?.trim();
  return keychainToken
    ? { token: keychainToken, source: "keychain" }
    : { source: "missing" };
}
