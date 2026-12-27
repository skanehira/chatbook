import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./src/server/index.ts" with { type: "cf-worker" };

/**
 * The entrypoint is imported as a module so `cf workers types` can infer the
 * Worker's exports for `cloudflare:test`.
 *
 * Every secret declared here is required: a deploy fails until it is set on
 * the Worker (`cf workers secrets update`). `LLM_BASE_URL`, `LLM_MODEL` and
 * `LLM_WEB_SEARCH_SUPPORTED` are secrets too, so local `.dev.vars` overrides
 * keep reaching the Worker.
 */
export default defineConfig({
  worker: {
    name: "chatbook",
    compatibilityDate: "2026-07-11",
    compatibilityFlags: ["nodejs_compat"],
    entrypoint,
    assets: {
      notFoundHandling: "single-page-application",
      runWorkerFirst: ["/api/*"],
    },
    env: {
      DB: bindings.d1({
        name: "chatbook-db",
        id: "95640ec2-d069-40c4-94a5-63fc625e1c8f",
      }),
      PDF_BUCKET: bindings.r2({
        name: "chatbook-pdfs",
      }),
      LLM_API_KEY: bindings.secret(),
      LLM_BASE_URL: bindings.secret(),
      LLM_MODEL: bindings.secret(),
      LLM_WEB_SEARCH_SUPPORTED: bindings.secret(),
      AUTH_USERNAME: bindings.secret(),
      AUTH_PASSWORD: bindings.secret(),
      AUTH_SESSION_SECRET: bindings.secret(),
    },
  },
});
