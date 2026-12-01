import { expect, it } from "vite-plus/test";
import type { ThreadEvent, ThreadOptions, TurnOptions } from "@openai/codex-sdk";
import type { AgentEvent, AgentRequest } from "./agentRequest";
import { codexAnswerer, type StartCodexThread } from "./codexAnswerer";

const request: AgentRequest = {
  model: "gpt-5.5",
  system: "You read books.",
  turns: [{ role: "user", content: "What is slow start?" }],
  webSearch: false,
};

function message(id: string, text: string): ThreadEvent {
  return { type: "item.completed", item: { id, type: "agent_message", text } };
}

const completed: ThreadEvent = {
  type: "turn.completed",
  usage: {
    input_tokens: 70000,
    cached_input_tokens: 45000,
    cache_write_input_tokens: 0,
    output_tokens: 650,
    reasoning_output_tokens: 250,
  },
};

function starting(...events: ThreadEvent[]) {
  const threads: ThreadOptions[] = [];
  const turns: { input: string; options?: TurnOptions }[] = [];
  const start: StartCodexThread = (options) => {
    threads.push(options);
    return {
      runStreamed: async (input, turnOptions) => {
        turns.push({ input, options: turnOptions });
        return {
          events: (async function* () {
            yield* events;
          })(),
        };
      },
    };
  };
  return { start, threads, turns };
}

async function collect(events: AsyncIterable<AgentEvent>): Promise<AgentEvent[]> {
  const collected: AgentEvent[] = [];
  for await (const event of events) collected.push(event);
  return collected;
}

it("answers with the last thing Codex said, leaving out what it said on the way", async () => {
  const { start } = starting(
    { type: "thread.started", thread_id: "t" },
    { type: "turn.started" },
    message("item_0", "I'll check the official site."),
    message("item_2", "Slow start doubles the window each round trip."),
    completed,
  );

  const events = await collect(
    codexAnswerer(start, "/empty")(request, new AbortController().signal),
  );

  expect(events).toStrictEqual([
    { type: "text", text: "Slow start doubles the window each round trip." },
    { type: "done", usage: { inputTokens: 70000, outputTokens: 650, cachedInputTokens: 45000 } },
  ]);
});

it("keeps going past an error item, which Codex does not treat as fatal", async () => {
  const { start } = starting(
    { type: "item.completed", item: { id: "item_0", type: "error", message: "hook timeout" } },
    message("item_1", "Answer."),
    completed,
  );

  const events = await collect(
    codexAnswerer(start, "/empty")(request, new AbortController().signal),
  );

  expect(events[0]).toStrictEqual({ type: "text", text: "Answer." });
});

it("fails with Codex's reason when the turn fails", async () => {
  const { start } = starting({ type: "turn.failed", error: { message: "model not supported" } });

  await expect(
    collect(codexAnswerer(start, "/empty")(request, new AbortController().signal)),
  ).rejects.toThrow("model not supported");
});

it("fails with Codex's reason when the stream itself fails", async () => {
  const { start } = starting({ type: "error", message: "stream disconnected" });

  await expect(
    collect(codexAnswerer(start, "/empty")(request, new AbortController().signal)),
  ).rejects.toThrow("stream disconnected");
});

it("fails rather than saving an empty answer when Codex said nothing", async () => {
  const { start } = starting(completed);

  await expect(
    collect(codexAnswerer(start, "/empty")(request, new AbortController().signal)),
  ).rejects.toThrow("no answer");
});

it("puts the system prompt and the question into one input, read-only and without web search", async () => {
  const { start, threads, turns } = starting(message("item_0", "Answer."), completed);
  const signal = new AbortController().signal;

  await collect(codexAnswerer(start, "/empty")(request, signal));

  expect(threads).toStrictEqual([
    {
      model: "gpt-5.5",
      sandboxMode: "read-only",
      approvalPolicy: "never",
      workingDirectory: "/empty",
      skipGitRepoCheck: true,
      webSearchMode: "disabled",
    },
  ]);
  expect(turns).toStrictEqual([
    { input: "You read books.\n\nWhat is slow start?", options: { signal } },
  ]);
});

it("lets Codex search the web only when the question allows it", async () => {
  const { start, threads } = starting(message("item_0", "Answer."), completed);

  await collect(
    codexAnswerer(start, "/empty")({ ...request, webSearch: true }, new AbortController().signal),
  );

  expect(threads[0]?.webSearchMode).toBe("live");
});
