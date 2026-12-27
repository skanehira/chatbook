import { expect, it } from "vite-plus/test";
import { readRelayTarget } from "./relayTarget";

it.each([
  ["http://127.0.0.1:8790/claude", { port: 8790, agent: "claude" }],
  ["http://127.0.0.1:8790/codex", { port: 8790, agent: "codex" }],
])("relays %s to the agent it names", (baseUrl, target) => {
  expect(readRelayTarget(baseUrl)).toStrictEqual(target);
});

it.each([
  ["left empty, which is DeepSeek", undefined],
  ["", ""],
  ["a hosted provider", "https://api.openai.com/v1"],
  ["another local server", "http://127.0.0.1:11434/v1"],
  ["an agent with no port to listen on", "http://127.0.0.1/claude"],
  ["a host the relay does not listen on", "http://localhost:8790/claude"],
])("leaves %s alone", (_case, baseUrl) => {
  expect(readRelayTarget(baseUrl)).toBeNull();
});
