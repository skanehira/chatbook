import path from "node:path";
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vite-plus";

export default defineConfig({
  plugins: [
    cloudflareTest(async () => {
      const migrationsPath = path.join(__dirname, "migrations");
      const migrations = await readD1Migrations(migrationsPath);

      return {
        config: true,
        miniflare: {
          bindings: {
            TEST_MIGRATIONS: migrations,
            // MSW covers every upstream call, so the key only has to exist.
            // Without it the chat route short-circuits with a 500 wherever
            // .dev.vars is absent, such as CI.
            LLM_API_KEY: "test-key",
            // Deliberately not DeepSeek's: the chat tests mock this host, so a
            // request that ignored these settings would go somewhere MSW does
            // not answer instead of quietly passing on the built-in default.
            LLM_BASE_URL: "https://llm.test",
            LLM_MODEL: "test-model",
            // Declared here because CI has no `.dev.vars`, and
            // `cloudflare.config.ts` makes every secret required.
            LLM_WEB_SEARCH_SUPPORTED: "true",
            // The guard refuses everything when these are missing, so without
            // them every test here would be checking the same 401.
            AUTH_USERNAME: "test-user",
            AUTH_PASSWORD: "test-password",
            AUTH_SESSION_SECRET: "test-session-secret",
          },
        },
      };
    }),
  ],
  test: {
    include: ["test/worker/**/*.test.ts"],
    setupFiles: ["./test/worker/setup/msw.ts"],
  },
});
