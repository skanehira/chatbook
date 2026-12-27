import type { ThreadEvent, ThreadOptions, TurnOptions } from "@openai/codex-sdk";
import { composePrompt, type AgentEvent, type Answerer } from "./agentRequest";

export type StartCodexThread = (options: ThreadOptions) => {
  runStreamed(
    input: string,
    turnOptions?: TurnOptions,
  ): Promise<{ events: AsyncIterable<ThreadEvent> }>;
};

/**
 * Answers with Codex through its SDK, read-only in an empty directory, with web
 * search only when the question allows it.
 *
 * The system prompt travels in the input rather than in `--config`: the SDK
 * hands config to the CLI as arguments, and a whole book does not fit in one.
 */
export function codexAnswerer(start: StartCodexThread, workingDirectory: string): Answerer {
  return async function* (request, signal) {
    const thread = start({
      model: request.model,
      sandboxMode: "read-only",
      approvalPolicy: "never",
      workingDirectory,
      skipGitRepoCheck: true,
      webSearchMode: request.webSearch ? "live" : "disabled",
    });
    const { events } = await thread.runStreamed(
      `${request.system}\n\n${composePrompt(request.turns)}`,
      { signal },
    );
    yield* readCodexEvents(events);
  };
}

/**
 * Codex writes each message whole, never in deltas, and says what it is about
 * to do in messages of its own before it answers, so only the last message of
 * the turn is the answer.
 */
async function* readCodexEvents(events: AsyncIterable<ThreadEvent>): AsyncGenerator<AgentEvent> {
  let answer = "";
  for await (const event of events) {
    if (event.type === "item.completed" && event.item.type === "agent_message") {
      answer = event.item.text;
    } else if (event.type === "turn.failed") {
      throw new Error(event.error.message);
    } else if (event.type === "error") {
      throw new Error(event.message);
    } else if (event.type === "turn.completed") {
      if (!answer) throw new Error("Codex finished the turn with no answer");
      yield { type: "text", text: answer };
      yield {
        type: "done",
        usage: {
          inputTokens: event.usage.input_tokens,
          outputTokens: event.usage.output_tokens,
          cachedInputTokens: event.usage.cached_input_tokens,
        },
      };
      return;
    }
  }
}
