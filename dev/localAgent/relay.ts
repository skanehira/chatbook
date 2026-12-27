import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { readAgentRequest, type AgentEvent, type Answerer, type Endpoint } from "./agentRequest";

const ROUTE = /^\/([^/]+)\/(chat\/completions|responses)$/;

/**
 * An OpenAI-compatible endpoint answered by local coding agents.
 *
 * `POST /<agent>/chat/completions` and `POST /<agent>/responses` stream the
 * answer of the agent registered under `<agent>`, in the event shapes
 * `llmService.ts` reads.
 */
export function createRelayServer(answerers: Record<string, Answerer>): Server {
  return createServer((request, response) => {
    void relay(answerers, request, response);
  });
}

async function relay(
  answerers: Record<string, Answerer>,
  request: IncomingMessage,
  response: ServerResponse,
): Promise<void> {
  const route = request.method === "POST" ? ROUTE.exec(request.url ?? "") : null;
  if (!route) {
    refuse(response, 404, `Nothing answers ${request.method} ${request.url}`);
    return;
  }
  const [, name, endpoint] = route as unknown as [string, string, Endpoint];
  const answerer = answerers[name];
  if (!answerer) {
    refuse(
      response,
      404,
      `No local agent is called "${name}". Point LLM_BASE_URL at one of: ${Object.keys(answerers).join(", ")}`,
    );
    return;
  }

  const controller = new AbortController();
  response.on("close", () => {
    if (!response.writableFinished) controller.abort();
  });

  let started = false;
  try {
    const agentRequest = readAgentRequest(endpoint, JSON.parse(await readBody(request)));
    for await (const event of answerer(agentRequest, controller.signal)) {
      if (!started) {
        response.writeHead(200, {
          "Content-Type": "text/event-stream",
          "Cache-Control": "no-cache",
        });
        started = true;
      }
      response.write(encode(endpoint, agentRequest.model, event));
      if (event.type === "done") {
        response.end(endpoint === "chat/completions" ? "data: [DONE]\n\n" : "");
        return;
      }
    }
    throw new Error("The agent stopped without finishing its answer");
  } catch (error) {
    if (controller.signal.aborted) return;
    const reason = error instanceof Error ? error : new Error(String(error));
    if (started) {
      // The Worker counts a stream that ends cleanly as a finished answer and
      // saves it, so a failure partway has to break the connection instead —
      // once what was written has left, or the break lands before the headers
      // and the OpenAI SDK retries it as a failed connection.
      await new Promise((resolve) => response.write("", resolve));
      response.destroy(reason);
    } else {
      // Not a 5xx: the OpenAI SDK retries those, which would run the agent
      // again for every retry.
      refuse(response, 400, reason.message);
    }
  }
}

async function readBody(request: IncomingMessage): Promise<string> {
  let body = "";
  for await (const chunk of request) body += chunk;
  return body;
}

function refuse(response: ServerResponse, status: number, message: string): void {
  response
    .writeHead(status, { "Content-Type": "application/json" })
    .end(JSON.stringify({ error: { message, type: "local_agent_error" } }));
}

function encode(endpoint: Endpoint, model: string, event: AgentEvent): string {
  return `data: ${JSON.stringify(
    endpoint === "chat/completions" ? chatCompletionsChunk(model, event) : responsesEvent(event),
  )}\n\n`;
}

function chatCompletionsChunk(model: string, event: AgentEvent) {
  const chunk = { id: "local-agent", object: "chat.completion.chunk", created: 0, model };
  if (event.type === "text") {
    return {
      ...chunk,
      choices: [{ index: 0, delta: { content: event.text }, finish_reason: null }],
    };
  }
  const { inputTokens, outputTokens, cachedInputTokens } = event.usage;
  return {
    ...chunk,
    choices: [],
    usage: {
      prompt_tokens: inputTokens,
      completion_tokens: outputTokens,
      total_tokens: inputTokens + outputTokens,
      prompt_cache_hit_tokens: cachedInputTokens,
    },
  };
}

function responsesEvent(event: AgentEvent) {
  if (event.type === "text") return { type: "response.output_text.delta", delta: event.text };
  const { inputTokens, outputTokens, cachedInputTokens } = event.usage;
  return {
    type: "response.completed",
    response: {
      usage: {
        input_tokens: inputTokens,
        output_tokens: outputTokens,
        input_tokens_details: { cached_tokens: cachedInputTokens },
      },
    },
  };
}
