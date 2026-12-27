import {
  OAuthResourceServer,
  insufficientScope,
  type AuthorizationServerBinding,
} from "@cloudflare/workers-oauth-provider";
import { createMcpHandler } from "agents/mcp/server";
import { env as cloudflareEnv } from "cloudflare:workers";
import { z } from "zod";
import type { AuthProps, Env, OdooConnection } from "./types";
import { getAccessIdentity } from "./auth/access";
import { decryptSecret, encryptSecret } from "./lib/crypto";
import { callOdoo } from "./lib/odoo";
import { writeAudit } from "./lib/audit";
import { validateOdooBaseUrl } from "./lib/policy";
import { ensureTenant } from "./lib/tenant";
import { createGatewayMcpServer } from "./mcp/tools";

interface RuntimeEnv extends Env {
  AUTH_SERVER: AuthorizationServerBinding<AuthProps>;
}

const connectionSchema = z.object({
  label: z.string().trim().min(2).max(80),
  baseUrl: z.string().url().max(500),
  databaseName: z.string().trim().min(1).max(128),
  username: z.string().trim().min(1).max(254),
  apiKey: z.string().min(16).max(2048),
  apiMode: z.enum(["json2", "legacy-jsonrpc"]),
});

const hostnames = (cloudflareEnv.GATEWAY_HOSTS ?? "")
  .split(",")
  .map((host) => host.trim())
  .filter(Boolean);

// Construct the request handler once at module scope. Its factory still creates
// a fresh McpServer per request, avoiding shared protocol state.
const mcpHandler = createMcpHandler(createGatewayMcpServer, {
  route: "/mcp",
  legacy: "stateless",
  allowedHostnames: hostnames,
  allowedOriginHostnames: hostnames,
  corsOptions: false,
  onerror(error) {
    console.error(JSON.stringify({ event: "mcp_error", message: error.message }));
  },
});

const oauthResource = new OAuthResourceServer<RuntimeEnv, AuthProps>({
  resourceMetadata: {
    resource: cloudflareEnv.MCP_SERVER_URL,
    authorization_servers: [cloudflareEnv.AUTH_SERVER_URL],
  },
  requiredScopes: ["odoo:read"],
  validateToken: (workerEnv) => workerEnv.AUTH_SERVER.validateToken,
  handler: {
    fetch(request, workerEnv, context) {
      if (!context.auth.scope.includes("odoo:read")) {
        return insufficientScope(context.auth, ["odoo:read"]);
      }
      return mcpHandler(request, workerEnv, context);
    },
  },
});

function json(data: unknown, status = 200): Response {
  return Response.json(data, {
    status,
    headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
  });
}

function withSecurityHeaders(response: Response): Response {
  const headers = new Headers(response.headers);
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("X-Frame-Options", "DENY");
  headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  headers.set("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  headers.set("Content-Security-Policy", "default-src 'self'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'");
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

function isConfiguredHttpsUrl(value: string | undefined): boolean {
  if (!value || /REPLACE_WITH|YOUR-TEAM|example\.com|example\.test/i.test(value)) return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password;
  } catch {
    return false;
  }
}

function isConfiguredOdooAllowlist(value: string | undefined): boolean {
  if (!value?.trim()) return false;
  const hosts = value.split(",").map((host) => host.trim()).filter(Boolean);
  return hosts.length > 0 && hosts.every((host) =>
    !/REPLACE_WITH|example\.com|example\.test|YOUR-TEAM/i.test(host) &&
    !host.includes("://") && !host.includes("/") && !host.includes(":") && !host.includes("*")
  );
}

function assertGatewayHost(request: Request, workerEnv: Env): Response | null {
  const allowed = workerEnv.GATEWAY_HOSTS.split(",").map((host) => host.trim().toLowerCase()).filter(Boolean);
  const hostname = new URL(request.url).hostname.toLowerCase();
  if (!allowed.length) return json({ error: "Gateway host allowlist is not configured." }, 503);
  if (!allowed.includes(hostname)) return json({ error: "Unrecognized gateway host." }, 421);
  return null;
}

function assertSameOriginMutation(request: Request): Response | null {
  const origin = request.headers.get("Origin");
  if (!origin || origin !== new URL(request.url).origin) {
    return json({ error: "Cross-origin or origin-less state changes are not accepted." }, 403);
  }
  return null;
}

async function getTenantContext(request: Request, workerEnv: Env) {
  const identity = await getAccessIdentity(request, workerEnv);
  if (!identity) return null;
  const tenantId = await ensureTenant(workerEnv, identity);
  return { identity, tenantId };
}

async function getTenantConnection(
  workerEnv: Env,
  tenantId: string,
  connectionId: string,
): Promise<OdooConnection | null> {
  return workerEnv.DB.prepare(
    `SELECT id, tenant_id, label, base_url, database_name, username, api_mode,
            credential_ciphertext, status, created_at, last_used_at
       FROM odoo_connections
      WHERE id = ? AND tenant_id = ?
      LIMIT 1`
  ).bind(connectionId, tenantId).first<OdooConnection>();
}

async function bestEffortAudit(workerEnv: Env, event: Parameters<typeof writeAudit>[1]): Promise<void> {
  try {
    await writeAudit(workerEnv, event);
  } catch (error) {
    console.error(JSON.stringify({
      event: "audit_write_failed",
      name: error instanceof Error ? error.name : "UnknownError",
      tool: event.toolName,
    }));
  }
}

async function dashboardApi(request: Request, workerEnv: Env): Promise<Response> {
  if (!["GET", "HEAD", "OPTIONS"].includes(request.method)) {
    const originError = assertSameOriginMutation(request);
    if (originError) return originError;
  }

  const context = await getTenantContext(request, workerEnv);
  if (!context) return json({ error: "Cloudflare Access authentication required." }, 401);
  const { identity, tenantId } = context;
  const url = new URL(request.url);
  const path = url.pathname;

  if (path === "/api/overview" && request.method === "GET") {
    const days = Math.min(30, Math.max(1, Number(url.searchParams.get("days") ?? "7") || 7));
    const since = new Date(Date.now() - days * 86_400_000).toISOString();
    const [summary, timeline, tools, statuses, recent] = await Promise.all([
      workerEnv.DB.prepare(
        `SELECT COUNT(*) AS total,
          SUM(CASE WHEN status = 'success' THEN 1 ELSE 0 END) AS successes,
          SUM(CASE WHEN status IN ('blocked','error') THEN 1 ELSE 0 END) AS failures,
          SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) AS pending,
          AVG(latency_ms) AS avg_latency
         FROM audit_events WHERE tenant_id = ? AND created_at >= ?`
      ).bind(tenantId, since).first<Record<string, number>>(),
      workerEnv.DB.prepare(
        `SELECT strftime('%Y-%m-%d', created_at) AS day, COUNT(*) AS requests,
          SUM(CASE WHEN status = 'success' THEN 1 ELSE 0 END) AS successes,
          SUM(CASE WHEN status IN ('blocked','error') THEN 1 ELSE 0 END) AS failures
         FROM audit_events WHERE tenant_id = ? AND created_at >= ?
         GROUP BY strftime('%Y-%m-%d', created_at) ORDER BY day ASC`
      ).bind(tenantId, since).all(),
      workerEnv.DB.prepare(
        `SELECT tool_name AS name, COUNT(*) AS count FROM audit_events
         WHERE tenant_id = ? AND created_at >= ? GROUP BY tool_name ORDER BY count DESC LIMIT 8`
      ).bind(tenantId, since).all(),
      workerEnv.DB.prepare(
        `SELECT status AS name, COUNT(*) AS count FROM audit_events
         WHERE tenant_id = ? AND created_at >= ? GROUP BY status`
      ).bind(tenantId, since).all(),
      workerEnv.DB.prepare(
        `SELECT id, tool_name, operation, status, latency_ms, error_code, created_at
         FROM audit_events WHERE tenant_id = ? ORDER BY created_at DESC LIMIT 50`
      ).bind(tenantId).all(),
    ]);
    const total = Number(summary?.total ?? 0);
    const successes = Number(summary?.successes ?? 0);
    return json({
      rangeDays: days,
      summary: {
        totalRequests: total,
        successRate: total ? Math.round((successes / total) * 1000) / 10 : 0,
        failures: Number(summary?.failures ?? 0),
        pendingApprovals: Number(summary?.pending ?? 0),
        averageLatencyMs: Math.round(Number(summary?.avg_latency ?? 0)),
      },
      timeline: timeline.results,
      tools: tools.results,
      statuses: statuses.results,
      recent: recent.results.slice(0, 12),
      events: recent.results,
    });
  }

  if (path === "/api/connections" && request.method === "GET") {
    const rows = await workerEnv.DB.prepare(
      `SELECT id, label, base_url, database_name, api_mode, status, last_used_at, created_at
         FROM odoo_connections WHERE tenant_id = ? ORDER BY created_at DESC`
    ).bind(tenantId).all();
    return json({ connections: rows.results });
  }

  if (path === "/api/connections" && request.method === "POST") {
    const body = connectionSchema.safeParse(await request.json().catch(() => null));
    if (!body.success) return json({ error: "Invalid connection details.", fields: body.error.flatten().fieldErrors }, 400);
    let baseUrl: string;
    try {
      baseUrl = validateOdooBaseUrl(body.data.baseUrl, workerEnv.ODOO_HOST_ALLOWLIST);
    } catch (error) {
      return json({ error: error instanceof Error ? error.message : "Odoo host rejected by policy." }, 400);
    }
    const connectionId = crypto.randomUUID();
    const encrypted = await encryptSecret(body.data.apiKey, workerEnv.CREDENTIAL_ENCRYPTION_KEY);
    await workerEnv.DB.prepare(
      `INSERT INTO odoo_connections
        (id, tenant_id, label, base_url, database_name, username, api_mode, credential_ciphertext, write_mode, status, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'approval', 'active', ?)`
    ).bind(
      connectionId, tenantId, body.data.label, baseUrl, body.data.databaseName,
      body.data.username, body.data.apiMode, encrypted, identity.subject,
    ).run();
    return json({
      connection: {
        id: connectionId, label: body.data.label, baseUrl, databaseName: body.data.databaseName,
        apiMode: body.data.apiMode, status: "active",
      },
    }, 201);
  }

  const testConnection = path.match(/^\/api\/connections\/([0-9a-f-]+)\/test$/i);
  if (testConnection && request.method === "POST") {
    const connection = await getTenantConnection(workerEnv, tenantId, testConnection[1]);
    if (!connection || connection.status !== "active") return json({ error: "Active connection not found." }, 404);
    const started = Date.now();
    try {
      const credential = await decryptSecret(connection.credential_ciphertext, workerEnv.CREDENTIAL_ENCRYPTION_KEY);
      await callOdoo(connection, credential, "res.partner", "search_read", [[]], { fields: ["id", "name"], limit: 1 });
      const latency = Date.now() - started;
      await workerEnv.DB.prepare("UPDATE odoo_connections SET last_used_at = datetime('now') WHERE id = ? AND tenant_id = ?")
        .bind(connection.id, tenantId).run();
      await bestEffortAudit(workerEnv, {
        tenantId, userId: identity.subject, connectionId: connection.id,
        toolName: "connection_test", operation: "search_read", status: "success", latencyMs: latency,
      });
      return json({ ok: true, latencyMs: latency });
    } catch (error) {
      await bestEffortAudit(workerEnv, {
        tenantId, userId: identity.subject, connectionId: connection.id,
        toolName: "connection_test", operation: "search_read", status: "error",
        latencyMs: Date.now() - started, errorCode: error instanceof Error ? error.name : "UNKNOWN_ERROR",
      });
      return json({ ok: false, error: error instanceof Error ? error.message : "Odoo connection failed." }, 502);
    }
  }

  const revokeConnection = path.match(/^\/api\/connections\/([0-9a-f-]+)$/i);
  if (revokeConnection && request.method === "DELETE") {
    const result = await workerEnv.DB.prepare(
      "UPDATE odoo_connections SET status = 'revoked', updated_at = datetime('now') WHERE id = ? AND tenant_id = ? AND status != 'revoked'"
    ).bind(revokeConnection[1], tenantId).run();
    if (!result.meta.changes) return json({ error: "Connection not found." }, 404);
    return json({ revoked: true });
  }

  if (path === "/api/approvals" && request.method === "GET") {
    const rows = await workerEnv.DB.prepare(
      `SELECT id, connection_id, requested_by, action_type, payload_ciphertext, summary, reason, status, expires_at, created_at
         FROM pending_approvals WHERE tenant_id = ?
         ORDER BY CASE status WHEN 'pending' THEN 0 ELSE 1 END, created_at DESC LIMIT 50`
    ).bind(tenantId).all<{
      id: string; connection_id: string; requested_by: string; action_type: string;
      payload_ciphertext: string; summary: string; reason: string; status: string;
      expires_at: string; created_at: string;
    }>();

    // An approver must see the exact proposed values, not just a list of field names.
    // The payload remains encrypted at rest and is returned only to this Access-authenticated tenant.
    const approvals = await Promise.all(rows.results.map(async (row) => {
      try {
        const payload = JSON.parse(await decryptSecret(
          row.payload_ciphertext,
          workerEnv.CREDENTIAL_ENCRYPTION_KEY,
        )) as { model?: string; recordIds?: number[]; values?: Record<string, unknown> };
        return {
          id: row.id, connection_id: row.connection_id, requested_by: row.requested_by,
          action_type: row.action_type, summary: row.summary, reason: row.reason,
          status: row.status, expires_at: row.expires_at, created_at: row.created_at,
          proposal: {
            model: payload.model ?? "unknown",
            recordIds: Array.isArray(payload.recordIds) ? payload.recordIds : [],
            values: payload.values && typeof payload.values === "object" ? payload.values : {},
          },
        };
      } catch {
        return {
          id: row.id, connection_id: row.connection_id, requested_by: row.requested_by,
          action_type: row.action_type, summary: row.summary, reason: row.reason,
          status: row.status, expires_at: row.expires_at, created_at: row.created_at,
          proposal: null,
        };
      }
    }));
    return json({ approvals });
  }

  const approvalAction = path.match(/^\/api\/approvals\/([0-9a-f-]+)\/(approve|reject)$/i);
  if (approvalAction && request.method === "POST") {
    const [, approvalId, decision] = approvalAction;
    const approval = await workerEnv.DB.prepare(
      `SELECT id, connection_id, requested_by, payload_ciphertext, summary, status, expires_at
         FROM pending_approvals WHERE id = ? AND tenant_id = ? LIMIT 1`
    ).bind(approvalId, tenantId).first<{
      id: string; connection_id: string; requested_by: string; payload_ciphertext: string;
      summary: string; status: string; expires_at: string;
    }>();
    if (!approval) return json({ error: "Approval request not found." }, 404);
    if (approval.status !== "pending") return json({ error: "Approval is already " + approval.status + "." }, 409);

    if (decision === "reject") {
      const rejected = await workerEnv.DB.prepare(
        "UPDATE pending_approvals SET status = 'rejected', approved_by = ?, completed_at = datetime('now') WHERE id = ? AND tenant_id = ? AND status = 'pending'"
      ).bind(identity.subject, approvalId, tenantId).run();
      if (!rejected.meta.changes) return json({ error: "Approval was already processed." }, 409);
      await bestEffortAudit(workerEnv, {
        tenantId, userId: identity.subject, connectionId: approval.connection_id,
        toolName: "approval_reject", operation: "odoo.update", status: "blocked",
      });
      return json({ rejected: true });
    }

    const claimed = await workerEnv.DB.prepare(
      "UPDATE pending_approvals SET status = 'processing', approved_by = ? WHERE id = ? AND tenant_id = ? AND status = 'pending' AND expires_at > ?"
    ).bind(identity.subject, approvalId, tenantId, new Date().toISOString()).run();
    if (!claimed.meta.changes) return json({ error: "Approval expired or was already processed." }, 409);

    const started = Date.now();
    try {
      const connection = await getTenantConnection(workerEnv, tenantId, approval.connection_id);
      if (!connection || connection.status !== "active") throw new Error("The linked Odoo connection is no longer active.");
      const payload = JSON.parse(await decryptSecret(approval.payload_ciphertext, workerEnv.CREDENTIAL_ENCRYPTION_KEY)) as {
        model: "res.partner" | "crm.lead";
        recordIds: number[];
        values: Record<string, unknown>;
      };
      const credential = await decryptSecret(connection.credential_ciphertext, workerEnv.CREDENTIAL_ENCRYPTION_KEY);
      const result = await callOdoo(connection, credential, payload.model, "write", [payload.recordIds, payload.values]);
      await workerEnv.DB.prepare(
        "UPDATE pending_approvals SET status = 'approved', completed_at = datetime('now') WHERE id = ? AND tenant_id = ? AND status = 'processing'"
      ).bind(approvalId, tenantId).run();
      await bestEffortAudit(workerEnv, {
        tenantId, userId: identity.subject, connectionId: connection.id,
        toolName: "approval_execute", operation: "odoo.write", status: "success",
        latencyMs: Date.now() - started, recordRef: payload.recordIds.join(","),
      });
      return json({ approved: true, result });
    } catch (error) {
      await workerEnv.DB.prepare(
        "UPDATE pending_approvals SET status = 'failed', completed_at = datetime('now') WHERE id = ? AND tenant_id = ? AND status = 'processing'"
      ).bind(approvalId, tenantId).run();
      await bestEffortAudit(workerEnv, {
        tenantId, userId: identity.subject, connectionId: approval.connection_id,
        toolName: "approval_execute", operation: "odoo.write", status: "error",
        latencyMs: Date.now() - started, errorCode: error instanceof Error ? error.name : "UNKNOWN_ERROR",
      });
      return json({ error: error instanceof Error ? error.message : "Approved operation failed." }, 502);
    }
  }

  return json({ error: "API route not found." }, 404);
}

export default {
  async fetch(request: Request, workerEnv: RuntimeEnv, context: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === "/health" || url.pathname === "/health/live") {
      return withSecurityHeaders(json({ service: "odoo-mcp-gateway", status: "ok", version: "2.0.0" }));
    }

    if (url.pathname === "/health/ready") {
      const checks: Record<string, boolean> = {
        gatewayHosts: Boolean(workerEnv.GATEWAY_HOSTS?.trim()) &&
          !/example\\.com|REPLACE_WITH/i.test(workerEnv.GATEWAY_HOSTS),
        resourceUrl: isConfiguredHttpsUrl(workerEnv.MCP_SERVER_URL),
        authorizationUrl: isConfiguredHttpsUrl(workerEnv.AUTH_SERVER_URL),
        accessIdentity: Boolean(
          workerEnv.CF_ACCESS_TEAM_DOMAIN && workerEnv.CF_ACCESS_AUD_CONSOLE &&
          !/YOUR-TEAM|REPLACE_WITH|example\\.com/i.test(workerEnv.CF_ACCESS_TEAM_DOMAIN + workerEnv.CF_ACCESS_AUD_CONSOLE),
        ),
        odooAllowlist: isConfiguredOdooAllowlist(workerEnv.ODOO_HOST_ALLOWLIST),
        encryptionKey: /^[a-fA-F0-9]{64}$/.test(workerEnv.CREDENTIAL_ENCRYPTION_KEY ?? ""),
        authorizationBinding: typeof workerEnv.AUTH_SERVER?.validateToken === "function",
        database: false,
      };
      try {
        await workerEnv.DB.prepare("SELECT 1 AS ok").first();
        checks.database = true;
      } catch (error) {
        console.error(JSON.stringify({ event: "readiness_database_check_failed", name: error instanceof Error ? error.name : "UnknownError" }));
      }
      const ready = Object.values(checks).every(Boolean);
      return withSecurityHeaders(json({
        service: "odoo-mcp-gateway",
        status: ready ? "ready" : "not_ready",
        checks,
      }, ready ? 200 : 503));
    }

    const hostError = assertGatewayHost(request, workerEnv);
    if (hostError) return withSecurityHeaders(hostError);

    if (url.pathname.startsWith("/api/")) {
      try {
        return withSecurityHeaders(await dashboardApi(request, workerEnv));
      } catch (error) {
        const requestId = crypto.randomUUID();
        console.error(JSON.stringify({
          event: "dashboard_api_error",
          requestId,
          path: url.pathname,
          method: request.method,
          errorName: error instanceof Error ? error.name : "UnknownError",
        }));
        return withSecurityHeaders(json({ error: "The gateway could not complete this request.", requestId }, 500));
      }
    }

    if (
      url.pathname === "/mcp" ||
      url.pathname === "/.well-known/oauth-protected-resource" ||
      url.pathname.startsWith("/.well-known/oauth-protected-resource/")
    ) {
      return withSecurityHeaders(await oauthResource.fetch(request, workerEnv, context));
    }

    return withSecurityHeaders(await workerEnv.ASSETS.fetch(request));
  },
};
