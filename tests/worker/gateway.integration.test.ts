import { beforeAll, describe, expect, it } from "vitest";
import { env } from "cloudflare:workers";
import worker from "../../src/index";
import { applyD1Migrations, createExecutionContext } from "cloudflare:test";
import type { Env } from "../../src/types";

type WorkerTestBindings = Env & {
  TEST_MIGRATIONS: Parameters<typeof applyD1Migrations>[1];
};

const bindings = env as unknown as WorkerTestBindings;

type HandlerEnv = Parameters<typeof worker.fetch>[1];

const runtimeEnv = {
  DB: bindings.DB,
  ASSETS: {
    fetch: async () => new Response("unused test asset"),
  },
  AUTH_SERVER: {
    validateToken: async () => ({ scope: ["odoo:read"] }),
  },
  MCP_SERVER_URL: "https://mcp.integration.test/mcp",
  AUTH_SERVER_URL: "https://auth.integration.test",
  GATEWAY_HOSTS: "mcp.integration.test,console.integration.test",
  ODOO_HOST_ALLOWLIST: "erp.integration.test",
  CF_ACCESS_TEAM_DOMAIN: "integration.cloudflareaccess.com",
  CF_ACCESS_AUD_CONSOLE: "integration-console-audience",
  CF_ACCESS_AUD_AUTH: "integration-auth-audience",
  CREDENTIAL_ENCRYPTION_KEY: "a".repeat(64),
} as unknown as HandlerEnv;

async function invoke(path: string): Promise<Response> {
  return worker.fetch(
    new Request("https://mcp.integration.test" + path),
    runtimeEnv,
    createExecutionContext(),
  );
}

describe("Cloudflare Worker runtime", () => {
  beforeAll(async () => {
    await applyD1Migrations(bindings.DB, bindings.TEST_MIGRATIONS);
  });

  it("serves the liveness endpoint from the actual Worker entry point", async () => {
    const response = await invoke("/health");
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      service: "odoo-mcp-gateway",
      status: "ok",
      version: "2.0.0",
    });
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
  });

  it("applies the real D1 migration in the local Cloudflare runtime", async () => {
    const result = await bindings.DB.prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name",
    ).all<{ name: string }>();
    const names = result.results.map((row) => row.name);
    expect(names).toEqual(expect.arrayContaining([
      "tenants",
      "tenant_members",
      "odoo_connections",
      "audit_events",
      "pending_approvals",
    ]));
  });

  it("reports readiness when all synthetic bindings and D1 are available", async () => {
    const response = await invoke("/health/ready");
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      service: "odoo-mcp-gateway",
      status: "ready",
      checks: {
        gatewayHosts: true,
        resourceUrl: true,
        authorizationUrl: true,
        accessIdentity: true,
        odooAllowlist: true,
        encryptionKey: true,
        authorizationBinding: true,
        database: true,
      },
    });
  });

  it("fails readiness for a malformed Odoo allowlist without disclosing configuration", async () => {
    const unsafeEnv = {
      ...runtimeEnv,
      ODOO_HOST_ALLOWLIST: "*.integration.test",
    } as HandlerEnv;
    const response = await worker.fetch(
      new Request("https://mcp.integration.test/health/ready"),
      unsafeEnv,
      createExecutionContext(),
    );
    expect(response.status).toBe(503);
    const body = await response.json() as { checks: Record<string, boolean> };
    expect(body.checks.odooAllowlist).toBe(false);
    expect(JSON.stringify(body)).not.toContain("integration-auth-audience");
    expect(JSON.stringify(body)).not.toContain("a".repeat(64));
  });
});
