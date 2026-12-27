import type { D1Migration } from "@cloudflare/vitest-plugin";

declare global {
  namespace Cloudflare {
    interface Env {
      TEST_MIGRATIONS: D1Migration[];
      // Injected by vitest.workers.config.ts. Declared here because
      // `cf workers types` only sees what cloudflare.config.ts declares, and
      // this exists only for the tests.
    }
  }
}
