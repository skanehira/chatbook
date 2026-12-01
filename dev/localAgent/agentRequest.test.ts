import { expect, it } from "vite-plus/test";
import { composePrompt } from "./agentRequest";

it("puts a first question to the agent as it was asked", () => {
  expect(composePrompt([{ role: "user", content: "What is slow start?" }])).toBe(
    "What is slow start?",
  );
});

it("puts the conversation so far ahead of the latest question", () => {
  expect(
    composePrompt([
      { role: "user", content: "What is slow start?" },
      { role: "assistant", content: "A TCP phase." },
      { role: "user", content: "When does it end?" },
    ]),
  ).toBe(`The conversation so far:

User: What is slow start?

Assistant: A TCP phase.

Reply to the user's latest message:

When does it end?`);
});
