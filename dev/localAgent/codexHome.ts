import { execFile } from "node:child_process";
import { lstat, mkdir, symlink } from "node:fs/promises";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import { Codex } from "@openai/codex-sdk";
import { z } from "zod";
import type { StartCodexThread } from "./codexAnswerer";

/**
 * Everything in Codex that could act on this machine rather than write an
 * answer: the shell, plugins, apps, hooks, memories, browsers, subagents.
 * `code_mode_host` stays on: web search is reached through it.
 */
const SWITCHED_OFF = [
  "shell_tool",
  "unified_exec",
  "apps",
  "plugins",
  "hooks",
  "memories",
  "browser_use",
  "computer_use",
  "in_app_browser",
  "tool_suggest",
  "skill_search",
  "sleep_tool",
  "multi_agent",
  "goals",
  "image_generation",
  "view_image",
].map((feature) => `features.${feature}=false`);

const mcpServersSchema = z.array(z.object({ name: z.string(), enabled: z.boolean() }));

/**
 * Starts Codex threads in a home of their own, so the user's `AGENTS.md`,
 * hooks and config stay out of the answer. Only the login is shared: the home
 * links to the user's `auth.json`.
 *
 * MCP servers configured outside any home (`/etc/codex`) still load, so each
 * one Codex reports as enabled is switched off by name.
 */
export async function startCodexThreads(home: string): Promise<StartCodexThread> {
  await mkdir(home, { recursive: true, mode: 0o700 });
  const login = join(home, "auth.json");
  const exists = await lstat(login).then(
    () => true,
    () => false,
  );
  if (!exists) {
    const userHome = process.env.CODEX_HOME || join(homedir(), ".codex");
    await symlink(join(userHome, "auth.json"), login);
  }

  const env = { ...definedEnv(), CODEX_HOME: home };
  const servers = await enabledMcpServers(env);
  const codex = new Codex({
    env,
    configOverrides: [
      ...SWITCHED_OFF,
      ...servers.map((name) => `mcp_servers.${name}.enabled=false`),
    ],
  });
  return (options) => codex.startThread(options);
}

async function enabledMcpServers(env: Record<string, string>): Promise<string[]> {
  const { stdout } = await promisify(execFile)(
    process.execPath,
    [codexCli(), "mcp", "list", "--json", ...SWITCHED_OFF.flatMap((setting) => ["-c", setting])],
    { env },
  );
  return mcpServersSchema
    .parse(JSON.parse(stdout))
    .filter((server) => server.enabled)
    .map((server) => server.name);
}

function codexCli(): string {
  const sdk = createRequire(import.meta.resolve("@openai/codex-sdk"));
  const manifest = sdk.resolve("@openai/codex/package.json");
  const { bin } = z.object({ bin: z.object({ codex: z.string() }) }).parse(sdk(manifest));
  return join(dirname(manifest), bin.codex);
}

function definedEnv(): Record<string, string> {
  return Object.fromEntries(
    Object.entries(process.env).filter(
      (entry): entry is [string, string] => entry[1] !== undefined,
    ),
  );
}
