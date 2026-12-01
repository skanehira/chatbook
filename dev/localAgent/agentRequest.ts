import { z } from "zod";

export interface AgentTurn {
  role: "user" | "assistant";
  content: string;
}

export interface AgentRequest {
  model: string;
  system: string;
  turns: AgentTurn[];
  webSearch: boolean;
}

export interface AgentUsage {
  inputTokens: number;
  outputTokens: number;
  cachedInputTokens: number;
}

export type AgentEvent = { type: "text"; text: string } | { type: "done"; usage: AgentUsage };

export type Answerer = (request: AgentRequest, signal: AbortSignal) => AsyncIterable<AgentEvent>;

const turnSchema = z.object({
  role: z.enum(["user", "assistant"]),
  content: z.string(),
});

const chatCompletionsBodySchema = z.object({
  model: z.string(),
  messages: z.array(
    z.union([z.object({ role: z.literal("system"), content: z.string() }), turnSchema]),
  ),
});

const responsesBodySchema = z.object({
  model: z.string(),
  instructions: z.string(),
  input: z.array(turnSchema),
});

export type Endpoint = "chat/completions" | "responses";

/**
 * Reads the request the Worker sends to an OpenAI-compatible provider as the
 * question an agent is to answer. Only the Responses endpoint is ever asked
 * with web search on, so which endpoint was called is what says whether the
 * agent may search.
 */
export function readAgentRequest(endpoint: Endpoint, body: unknown): AgentRequest {
  if (endpoint === "responses") {
    const { model, instructions, input } = responsesBodySchema.parse(body);
    return { model, system: instructions, turns: input, webSearch: true };
  }

  const { model, messages } = chatCompletionsBodySchema.parse(body);
  const system = messages
    .filter((message) => message.role === "system")
    .map((message) => message.content)
    .join("\n\n");
  const turns = messages.filter((message): message is AgentTurn => message.role !== "system");
  return { model, system, turns, webSearch: false };
}

/**
 * The conversation as the single message an agent run starts from. Neither SDK
 * takes earlier assistant turns as input, so they are written into the prompt.
 */
export function composePrompt(turns: AgentTurn[]): string {
  const earlier = turns.slice(0, -1);
  const latest = turns.at(-1)?.content ?? "";
  if (earlier.length === 0) return latest;

  const transcript = earlier
    .map((turn) => `${turn.role === "user" ? "User" : "Assistant"}: ${turn.content}`)
    .join("\n\n");
  return `The conversation so far:\n\n${transcript}\n\nReply to the user's latest message:\n\n${latest}`;
}
