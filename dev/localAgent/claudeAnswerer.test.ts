import { expect, it } from "vite-plus/test";
import type { Options, SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import type { AgentEvent, AgentRequest } from "./agentRequest";
import { claudeAnswerer, type RunClaude } from "./claudeAnswerer";

function textDelta(text: string, parentToolUseId: string | null = null) {
  return {
    type: "stream_event",
    event: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } },
    parent_tool_use_id: parentToolUseId,
  } as unknown as SDKMessage;
}

function textBlockStart(parentToolUseId: string | null = null) {
  return {
    type: "stream_event",
    event: { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
    parent_tool_use_id: parentToolUseId,
  } as unknown as SDKMessage;
}

const success = {
  type: "result",
  subtype: "success",
  is_error: false,
  result: "TCP slow start",
  usage: {
    input_tokens: 6,
    cache_creation_input_tokens: 400,
    cache_read_input_tokens: 9000,
    output_tokens: 120,
  },
} as unknown as SDKMessage;

const request: AgentRequest = {
  model: "haiku",
  system: "You read books.",
  turns: [{ role: "user", content: "What is slow start?" }],
  webSearch: false,
};

function running(...messages: SDKMessage[]) {
  const calls: { prompt: string; options: Options }[] = [];
  const run: RunClaude = ({ prompt, options }) => {
    calls.push({ prompt, options });
    return (async function* () {
      yield* messages;
    })();
  };
  return { run, calls };
}

async function collect(events: AsyncIterable<AgentEvent>): Promise<AgentEvent[]> {
  const collected: AgentEvent[] = [];
  for await (const event of events) collected.push(event);
  return collected;
}

it("streams the text the answer is written in and what it cost", async () => {
  const { run } = running(
    { type: "system", subtype: "init" } as unknown as SDKMessage,
    textDelta("TCP "),
    textDelta("slow start"),
    { type: "assistant" } as unknown as SDKMessage,
    success,
  );

  const events = await collect(
    claudeAnswerer(run, "/empty")(request, new AbortController().signal),
  );

  expect(events).toStrictEqual([
    { type: "text", text: "TCP " },
    { type: "text", text: "slow start" },
    {
      type: "done",
      usage: { inputTokens: 9406, outputTokens: 120, cachedInputTokens: 9000 },
    },
  ]);
});

it("sets the text written after a search apart from the text written before it", async () => {
  const { run } = running(
    textBlockStart(),
    textDelta("Let me check."),
    textBlockStart(),
    textDelta("Node 26 is current."),
    success,
  );

  const events = await collect(
    claudeAnswerer(run, "/empty")(request, new AbortController().signal),
  );

  expect(events.filter((event) => event.type === "text")).toStrictEqual([
    { type: "text", text: "Let me check." },
    { type: "text", text: "\n\n" },
    { type: "text", text: "Node 26 is current." },
  ]);
});

it("leaves out what a subagent writes", async () => {
  const { run } = running(textDelta("inner", "toolu_1"), textDelta("answer"), success);

  const events = await collect(
    claudeAnswerer(run, "/empty")(request, new AbortController().signal),
  );

  expect(events.filter((event) => event.type === "text")).toStrictEqual([
    { type: "text", text: "answer" },
  ]);
});

it("fails with what Claude said when the turn ends in an error", async () => {
  const { run } = running({
    ...success,
    is_error: true,
    result: "Claude AI usage limit reached",
  } as SDKMessage);

  await expect(
    collect(claudeAnswerer(run, "/empty")(request, new AbortController().signal)),
  ).rejects.toThrow("Claude AI usage limit reached");
});

it("fails with the errors Claude listed when the run itself breaks", async () => {
  const { run } = running({
    type: "result",
    subtype: "error_during_execution",
    is_error: true,
    errors: ["model not found: deepseek-v4-flash"],
  } as unknown as SDKMessage);

  await expect(
    collect(claudeAnswerer(run, "/empty")(request, new AbortController().signal)),
  ).rejects.toThrow("model not found: deepseek-v4-flash");
});

it("asks with the system prompt and model, and with no tools at all", async () => {
  const { run, calls } = running(success);

  await collect(claudeAnswerer(run, "/empty")(request, new AbortController().signal));

  expect(calls).toHaveLength(1);
  expect(calls[0]?.prompt).toBe("What is slow start?");
  expect(calls[0]?.options).toMatchObject({
    systemPrompt: "You read books.",
    model: "haiku",
    tools: [],
    settingSources: [],
    persistSession: false,
    includePartialMessages: true,
    cwd: "/empty",
  });
});

it("lets Claude search the web only when the question allows it", async () => {
  const { run, calls } = running(success);

  await collect(
    claudeAnswerer(run, "/empty")({ ...request, webSearch: true }, new AbortController().signal),
  );

  expect(calls[0]?.options.tools).toStrictEqual(["WebSearch"]);
  expect(calls[0]?.options.allowedTools).toStrictEqual(["WebSearch"]);
});

it("stops Claude when the question is withdrawn", async () => {
  const { run, calls } = running(success);
  const controller = new AbortController();

  await collect(claudeAnswerer(run, "/empty")(request, controller.signal));
  controller.abort();

  expect(calls[0]?.options.abortController?.signal.aborted).toBe(true);
});
