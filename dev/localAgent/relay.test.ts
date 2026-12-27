import { afterEach, describe, expect, it } from "vite-plus/test";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import {
  streamChatCompletion,
  streamResponseWithWebSearch,
  type StreamUsage,
} from "../../src/server/services/llmService";
import type { AgentEvent, AgentRequest, Answerer } from "./agentRequest";
import { createRelayServer } from "./relay";

interface Outcome {
  tokens: string[];
  usage: StreamUsage | null;
  error: Error | null;
}

function collector() {
  const outcome: Outcome = { tokens: [], usage: null, error: null };
  const callbacks = {
    onToken: (token: string) => {
      outcome.tokens.push(token);
    },
    onDone: (usage: StreamUsage) => {
      outcome.usage = usage;
    },
    onError: (error: Error) => {
      outcome.error = error;
    },
  };
  return { outcome, callbacks };
}

function answering(...events: AgentEvent[]): Answerer & { requests: AgentRequest[] } {
  const requests: AgentRequest[] = [];
  const answerer = async function* (request: AgentRequest) {
    requests.push(request);
    yield* events;
  };
  return Object.assign(answerer, { requests });
}

function failing(message: string, onCall: () => void = () => {}): Answerer {
  return () => {
    onCall();
    return {
      [Symbol.asyncIterator]: () => ({ next: () => Promise.reject(new Error(message)) }),
    };
  };
}

const USAGE = { inputTokens: 120, outputTokens: 30, cachedInputTokens: 100 };

let server: Server;

async function start(answerers: Record<string, Answerer>): Promise<string> {
  server = createRelayServer(answerers);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

afterEach(async () => {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
});

describe("the chat completions endpoint", () => {
  it("streams the answer's text and reports what it cost", async () => {
    const answerer = answering(
      { type: "text", text: "TCP " },
      { type: "text", text: "slow start" },
      { type: "done", usage: USAGE },
    );
    const origin = await start({ claude: answerer });
    const { outcome, callbacks } = collector();

    await streamChatCompletion(
      { apiKey: "unused", baseURL: `${origin}/claude`, model: "sonnet" },
      [
        { role: "system", content: "You read books." },
        { role: "user", content: "What is it?" },
        { role: "assistant", content: "A protocol." },
        { role: "user", content: "And slow start?" },
      ],
      callbacks,
    );

    expect(outcome).toStrictEqual({ tokens: ["TCP ", "slow start"], usage: USAGE, error: null });
    expect(answerer.requests).toStrictEqual([
      {
        model: "sonnet",
        system: "You read books.",
        turns: [
          { role: "user", content: "What is it?" },
          { role: "assistant", content: "A protocol." },
          { role: "user", content: "And slow start?" },
        ],
        webSearch: false,
      },
    ]);
  });

  it("asks the agent once and hands its refusal back when it fails before answering", async () => {
    let calls = 0;
    const origin = await start({
      claude: failing("usage limit reached", () => {
        calls += 1;
      }),
    });
    const { outcome, callbacks } = collector();

    await streamChatCompletion(
      { apiKey: "unused", baseURL: `${origin}/claude`, model: "sonnet" },
      [{ role: "user", content: "Hi" }],
      callbacks,
    );

    expect(outcome.tokens).toStrictEqual([]);
    expect(outcome.usage).toBeNull();
    expect(outcome.error?.message).toContain("usage limit reached");
    expect(calls).toBe(1);
  });

  it("breaks the stream rather than finishing it when the agent fails partway", async () => {
    const origin = await start({
      claude: async function* () {
        yield { type: "text", text: "half an answer" };
        throw new Error("agent crashed");
      },
    });
    const { outcome, callbacks } = collector();

    await streamChatCompletion(
      { apiKey: "unused", baseURL: `${origin}/claude`, model: "sonnet" },
      [{ role: "user", content: "Hi" }],
      callbacks,
    );

    expect(outcome.tokens).toStrictEqual(["half an answer"]);
    expect(outcome.usage).toBeNull();
    expect(outcome.error).toBeInstanceOf(Error);
  });

  it("breaks the stream rather than finishing it when the agent stops without finishing", async () => {
    const origin = await start({
      claude: async function* () {
        yield { type: "text", text: "half an answer" };
      },
    });
    const { outcome, callbacks } = collector();

    await streamChatCompletion(
      { apiKey: "unused", baseURL: `${origin}/claude`, model: "sonnet" },
      [{ role: "user", content: "Hi" }],
      callbacks,
    );

    expect(outcome.tokens).toStrictEqual(["half an answer"]);
    expect(outcome.usage).toBeNull();
    expect(outcome.error).toBeInstanceOf(Error);
  });

  it("refuses a provider it has no agent for", async () => {
    const origin = await start({ claude: answering({ type: "done", usage: USAGE }) });
    const { outcome, callbacks } = collector();

    await streamChatCompletion(
      { apiKey: "unused", baseURL: `${origin}/gemini`, model: "sonnet" },
      [{ role: "user", content: "Hi" }],
      callbacks,
    );

    expect(outcome.usage).toBeNull();
    expect(outcome.error?.message).toContain("gemini");
  });
});

describe("the responses endpoint", () => {
  it("streams the answer with web search allowed and reports what it cost", async () => {
    const answerer = answering(
      { type: "text", text: "Node 26" },
      { type: "text", text: " is current" },
      { type: "done", usage: USAGE },
    );
    const origin = await start({ codex: answerer });
    const { outcome, callbacks } = collector();

    await streamResponseWithWebSearch(
      { apiKey: "unused", baseURL: `${origin}/codex`, model: "gpt-5.5" },
      "You read books.",
      [
        { role: "user", content: "Which Node?" },
        { role: "assistant", content: "Let me look." },
        { role: "user", content: "Go on." },
      ],
      callbacks,
    );

    expect(outcome).toStrictEqual({
      tokens: ["Node 26", " is current"],
      usage: USAGE,
      error: null,
    });
    expect(answerer.requests).toStrictEqual([
      {
        model: "gpt-5.5",
        system: "You read books.",
        turns: [
          { role: "user", content: "Which Node?" },
          { role: "assistant", content: "Let me look." },
          { role: "user", content: "Go on." },
        ],
        webSearch: true,
      },
    ]);
  });

  it("hands the agent's refusal back when it fails before answering", async () => {
    const origin = await start({
      codex: failing("not logged in"),
    });
    const { outcome, callbacks } = collector();

    await streamResponseWithWebSearch(
      { apiKey: "unused", baseURL: `${origin}/codex`, model: "gpt-5.5" },
      "You read books.",
      [{ role: "user", content: "Hi" }],
      callbacks,
    );

    expect(outcome.usage).toBeNull();
    expect(outcome.error?.message).toContain("not logged in");
  });

  it("breaks the stream rather than finishing it when the agent fails partway", async () => {
    const origin = await start({
      codex: async function* () {
        yield { type: "text", text: "half an answer" };
        throw new Error("agent crashed");
      },
    });
    const { outcome, callbacks } = collector();

    await streamResponseWithWebSearch(
      { apiKey: "unused", baseURL: `${origin}/codex`, model: "gpt-5.5" },
      "You read books.",
      [{ role: "user", content: "Hi" }],
      callbacks,
    );

    expect(outcome.tokens).toStrictEqual(["half an answer"]);
    expect(outcome.usage).toBeNull();
    expect(outcome.error).toBeInstanceOf(Error);
  });
});

it("stops the agent when the caller walks away", async () => {
  let agentSawAbort = false;
  let aborted!: () => void;
  const stopped = new Promise<void>((resolve) => {
    aborted = resolve;
  });
  const origin = await start({
    claude: async function* (_request, signal) {
      signal.addEventListener("abort", () => {
        agentSawAbort = true;
        aborted();
      });
      yield { type: "text", text: "thinking" };
      await stopped;
    },
  });
  const controller = new AbortController();
  const { callbacks } = collector();

  const streaming = streamChatCompletion(
    { apiKey: "unused", baseURL: `${origin}/claude`, model: "sonnet" },
    [{ role: "user", content: "Hi" }],
    { ...callbacks, onToken: () => controller.abort() },
    controller.signal,
  );

  await stopped;
  await streaming;

  expect(agentSawAbort).toBe(true);
});
