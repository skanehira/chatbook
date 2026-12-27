import { mkdir, readFile } from "node:fs/promises";
import type { Server } from "node:http";
import { homedir } from "node:os";
import { join } from "node:path";
import { parseEnv } from "node:util";
import type { Plugin } from "vite";
import type { Answerer } from "./agentRequest";
import { readRelayTarget, type LocalAgent } from "./relayTarget";

/**
 * Under the user's home rather than the OS temp directory: on Linux that is a
 * shared `/tmp`, where another user could plant a Codex `config.toml` first.
 */
const STATE = join(homedir(), ".cache", "chatbook-local-agent");

/**
 * The relay this process is running, kept outside the plugin: Vite re-evaluates
 * the config on a restart and starts the new server before it closes the old
 * one, so the old relay would still hold the port when the new one listens.
 */
const RUNNING = Symbol.for("chatbook.localAgentRelay");
const holder = globalThis as { [RUNNING]?: Server };

/**
 * Starts the local agent relay alongside `vp dev` when `.dev.vars` points
 * `LLM_BASE_URL` at it (`http://127.0.0.1:<port>/claude` or `/codex`), and
 * stops it with the dev server.
 */
export function localAgentRelay(): Plugin {
  return {
    name: "chatbook:local-agent-relay",
    apply: "serve",
    async configureServer(server) {
      await stopRunningRelay();
      const vars = await readFile(join(server.config.root, ".dev.vars"), "utf8").then(
        (text) => parseEnv(text),
        () => ({}) as NodeJS.Dict<string>,
      );
      const target = readRelayTarget(vars.LLM_BASE_URL);
      if (!target) return;

      const { logger } = server.config;
      if (!vars.LLM_MODEL) {
        logger.warn(
          `[local-agent] LLM_MODEL is empty, so the Worker asks ${target.agent} for DeepSeek's default model. Set it in .dev.vars (e.g. sonnet, gpt-6.2-sol).`,
        );
      }

      const answerer = await createAnswerer(target.agent).catch((error: Error) => {
        logger.warn(`[local-agent] Could not start ${target.agent} (${error.message}).`);
        return null;
      });
      if (!answerer) return;

      const { createRelayServer } = await import("./relay");
      const relay = createRelayServer({ [target.agent]: answerer });
      await listen(relay, target.port).then(
        () => {
          holder[RUNNING] = relay;
          logger.info(`[local-agent] ${target.agent} answers at ${vars.LLM_BASE_URL}`);
        },
        (error: Error) =>
          logger.warn(
            `[local-agent] Could not listen on 127.0.0.1:${target.port} (${error.message}). Chat goes to whatever already does.`,
          ),
      );
      server.httpServer?.on("close", () => {
        if (holder[RUNNING] === relay) void stopRunningRelay();
      });
    },
  };
}

async function createAnswerer(agent: LocalAgent): Promise<Answerer> {
  const workingDirectory = join(STATE, "workdir");
  await mkdir(workingDirectory, { recursive: true, mode: 0o700 });

  if (agent === "claude") {
    const [{ query }, { claudeAnswerer }] = await Promise.all([
      import("@anthropic-ai/claude-agent-sdk"),
      import("./claudeAnswerer"),
    ]);
    return claudeAnswerer(query, workingDirectory);
  }

  const [{ startCodexThreads }, { codexAnswerer }] = await Promise.all([
    import("./codexHome"),
    import("./codexAnswerer"),
  ]);
  return codexAnswerer(await startCodexThreads(join(STATE, "codex-home")), workingDirectory);
}

async function stopRunningRelay(): Promise<void> {
  const relay = holder[RUNNING];
  if (!relay) return;
  delete holder[RUNNING];
  relay.closeAllConnections();
  await new Promise((resolve) => relay.close(resolve));
}

function listen(server: Server, port: number): Promise<void> {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => {
      server.off("error", reject);
      resolve();
    });
  });
}
