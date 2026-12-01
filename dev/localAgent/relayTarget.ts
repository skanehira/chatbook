export const LOCAL_AGENTS = ["claude", "codex"] as const;

export type LocalAgent = (typeof LOCAL_AGENTS)[number];

/**
 * Which agent the Worker's `LLM_BASE_URL` asks for, and the port to relay it on,
 * or null when it points anywhere else.
 *
 * Only `127.0.0.1` is recognized: the relay listens on that address alone, and
 * `localhost` can resolve to `::1` first, where nothing would answer.
 */
export function readRelayTarget(
  baseUrl: string | undefined,
): { port: number; agent: LocalAgent } | null {
  if (!baseUrl || !URL.canParse(baseUrl)) return null;
  const url = new URL(baseUrl);
  const agent = LOCAL_AGENTS.find((name) => url.pathname === `/${name}`);
  if (url.protocol !== "http:" || url.hostname !== "127.0.0.1" || !url.port || !agent) {
    return null;
  }
  return { port: Number(url.port), agent };
}
