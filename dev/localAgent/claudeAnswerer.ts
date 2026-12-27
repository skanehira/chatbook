import type { Options, SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { composePrompt, type AgentEvent, type Answerer } from "./agentRequest";

export type RunClaude = (params: { prompt: string; options: Options }) => AsyncIterable<SDKMessage>;

/**
 * Answers with Claude through the Agent SDK, as the user `claude` is logged in
 * as. It gets no tools but web search, and only when the question allows it,
 * and runs in an empty directory with none of the user's settings, so all it
 * can do is write the answer.
 */
export function claudeAnswerer(run: RunClaude, workingDirectory: string): Answerer {
  return (request, signal) => {
    const abortController = new AbortController();
    signal.addEventListener("abort", () => abortController.abort(), { once: true });
    const tools = request.webSearch ? ["WebSearch"] : [];

    return readClaudeMessages(
      run({
        prompt: composePrompt(request.turns),
        options: {
          systemPrompt: request.system,
          model: request.model,
          tools,
          allowedTools: tools,
          settingSources: [],
          persistSession: false,
          includePartialMessages: true,
          cwd: workingDirectory,
          abortController,
        },
      }),
    );
  };
}

/**
 * Claude may write before it searches as well as after, each in a text block
 * of its own; the blocks are kept apart by a blank line so they do not run on
 * into one sentence.
 */
async function* readClaudeMessages(
  messages: AsyncIterable<SDKMessage>,
): AsyncGenerator<AgentEvent> {
  let written = false;
  for await (const message of messages) {
    if (message.type === "stream_event" && message.parent_tool_use_id === null) {
      const { event } = message;
      if (event.type === "content_block_start" && event.content_block.type === "text" && written) {
        yield { type: "text", text: "\n\n" };
      } else if (event.type === "content_block_delta" && event.delta.type === "text_delta") {
        written = true;
        yield { type: "text", text: event.delta.text };
      }
    } else if (message.type === "result") {
      if (message.subtype !== "success")
        throw new Error(message.errors.join("\n") || message.subtype);
      if (message.is_error) throw new Error(message.result);

      const { input_tokens, cache_creation_input_tokens, cache_read_input_tokens, output_tokens } =
        message.usage;
      yield {
        type: "done",
        usage: {
          inputTokens: input_tokens + cache_creation_input_tokens + cache_read_input_tokens,
          outputTokens: output_tokens,
          cachedInputTokens: cache_read_input_tokens,
        },
      };
      return;
    }
  }
}
