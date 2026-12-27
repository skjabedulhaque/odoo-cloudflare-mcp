import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const migrations = await readD1Migrations(fileURLToPath(new URL("./migrations", import.meta.url)));

export default defineConfig({
  plugins: [
    cloudflareTest({
      main: "./src/index.ts",
      miniflare: {
        compatibilityDate: "2026-12-20",
        compatibilityFlags: ["nodejs_compat", "global_fetch_strictly_public"],
        d1Databases: ["DB"],
        bindings: {
          MCP_SERVER_URL: "https://mcp.integration.test/mcp",
          AUTH_SERVER_URL: "https://auth.integration.test",
          GATEWAY_HOSTS: "mcp.integration.test,console.integration.test",
          ODOO_HOST_ALLOWLIST: "erp.integration.test",
          CF_ACCESS_TEAM_DOMAIN: "integration.cloudflareaccess.com",
          CF_ACCESS_AUD_CONSOLE: "integration-console-audience",
          CF_ACCESS_AUD_AUTH: "integration-auth-audience",
          CREDENTIAL_ENCRYPTION_KEY: "a".repeat(64),
          TEST_MIGRATIONS: migrations,
        },
      },
    }),
  ],
  test: {
    include: ["tests/worker/**/*.test.ts"],
    testTimeout: 20_000,
    hookTimeout: 20_000,
  },
});
