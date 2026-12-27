import { McpServer } from "@modelcontextprotocol/server";
import { getMcpAuthContext } from "agents/mcp/server";
import { env } from "cloudflare:workers";
import { z } from "zod";
import type { AuthProps, Env, OdooConnection } from "../types";
import { decryptSecret, encryptSecret } from "../lib/crypto";
import { writeAudit } from "../lib/audit";
import { callOdoo } from "../lib/odoo";
import { allowedModelSchema, sanitizeDomain, sanitizeFields, validateModel, validateWriteValues } from "../lib/policy";

const runtime = env as unknown as Env;

function getIdentity(): AuthProps {
  const props = getMcpAuthContext()?.props as AuthProps | undefined;
  if (!props?.userId || !props.tenantId) throw new Error("An authenticated tenant identity is required.");
  return props;
}

async function requireScope(identity: AuthProps, toolName: string, scope: string): Promise<void> {
  if (!identity.grantedScopes?.includes(scope)) {
    try {
      await writeAudit(runtime, {
        tenantId: identity.tenantId, userId: identity.userId, toolName,
        operation: "scope_check", status: "blocked", errorCode: "INSUFFICIENT_SCOPE",
      });
    } catch {
      console.error(JSON.stringify({ event: "scope_audit_failed", tool: toolName }));
    }
    throw new Error("This operation requires the " + scope + " OAuth permission. Reconnect and approve the requested access.");
  }
}

async function bestEffortAudit(event: Parameters<typeof writeAudit>[1]): Promise<void> {
  try {
    await writeAudit(runtime, event);
  } catch {
    console.error(JSON.stringify({
      event: "audit_write_failed",
      tool: event.toolName,
      status: event.status,
    }));
  }
}

async function getConnection(identity: AuthProps, id: string): Promise<OdooConnection> {
  const connection = await runtime.DB.prepare(
    `SELECT id, tenant_id, label, base_url, database_name, username, api_mode,
            credential_ciphertext, status, created_at, last_used_at
       FROM odoo_connections
      WHERE id = ? AND tenant_id = ? AND status = 'active'
      LIMIT 1`
  ).bind(id, identity.tenantId).first<OdooConnection>();
  if (!connection) throw new Error("Active Odoo connection was not found in this tenant.");
  return connection;
}

async function invokeRead(
  identity: AuthProps,
  connectionId: string,
  toolName: string,
  model: "res.partner" | "crm.lead",
  method: "search_read" | "read",
  args: unknown[],
  kwargs: Record<string, unknown>,
): Promise<unknown> {
  const started = Date.now();
  let connection: OdooConnection | undefined;
  try {
    connection = await getConnection(identity, connectionId);
    const credential = await decryptSecret(connection.credential_ciphertext, runtime.CREDENTIAL_ENCRYPTION_KEY);
    const result = await callOdoo(connection, credential, model, method, args, kwargs);
    await runtime.DB.prepare("UPDATE odoo_connections SET last_used_at = datetime('now') WHERE id = ? AND tenant_id = ?")
      .bind(connection.id, identity.tenantId).run();
    await bestEffortAudit({
      tenantId: identity.tenantId, userId: identity.userId, connectionId: connection.id,
      toolName, operation: method, status: "success", latencyMs: Date.now() - started,
    });
    return result;
  } catch (error) {
    try {
      await writeAudit(runtime, {
        tenantId: identity.tenantId, userId: identity.userId,
        connectionId: connection?.id ?? connectionId, toolName, operation: method,
        status: "error", latencyMs: Date.now() - started,
        errorCode: error instanceof Error ? error.name : "UNKNOWN_ERROR",
      });
    } catch {
      console.error(JSON.stringify({ event: "tool_audit_failed", tool: toolName }));
    }
    throw error;
  }
}

function asText(value: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }] };
}

export function createGatewayMcpServer(): McpServer {
  const server = new McpServer({ name: "odoo-mcp-gateway", version: "2.0.0" });
  const identity = getIdentity();

  server.registerTool(
    "gateway_whoami",
    { description: "Show the authenticated gateway identity and granted permissions." },
    async () => asText({
      userId: identity.userId, tenantId: identity.tenantId,
      role: identity.role, grantedScopes: identity.grantedScopes,
    }),
  );

  server.registerTool(
    "odoo_list_connections",
    { description: "List active Odoo connections visible to the authenticated tenant. Secrets are never returned." },
    async () => {
      await requireScope(identity, "odoo_list_connections", "odoo:read");
      const rows = await runtime.DB.prepare(
        `SELECT id, label, base_url, database_name, api_mode, status, last_used_at, created_at
           FROM odoo_connections WHERE tenant_id = ? AND status = 'active'
           ORDER BY created_at DESC`
      ).bind(identity.tenantId).all();
      return asText(rows.results);
    },
  );

  server.registerTool(
    "odoo_search_records",
    {
      description: "Search approved Odoo partner or CRM lead records. Model, fields, filters and result count are restricted by gateway policy.",
      inputSchema: {
        connectionId: z.string().uuid(), model: allowedModelSchema,
        domain: z.array(z.array(z.unknown())).max(30).optional(),
        fields: z.array(z.string()).max(20).optional(),
        limit: z.number().int().min(1).max(100).optional(),
        offset: z.number().int().min(0).max(10000).optional(),
        order: z.enum(["id asc", "id desc", "write_date desc", "name asc", "name desc"]).optional(),
      },
    },
    async ({ connectionId, model, domain, fields, limit, offset, order }) => {
      await requireScope(identity, "odoo_search_records", "odoo:read");
      validateModel(model);
      const result = await invokeRead(
        identity, connectionId, "odoo_search_records", model, "search_read",
        [sanitizeDomain(model, domain)],
        { fields: sanitizeFields(model, fields ?? []), limit: limit ?? 25, offset: offset ?? 0, order: order ?? "write_date desc" },
      );
      return asText(result);
    },
  );

  server.registerTool(
    "odoo_get_record",
    {
      description: "Read one approved Odoo partner or CRM lead record by its numeric ID.",
      inputSchema: {
        connectionId: z.string().uuid(), model: allowedModelSchema,
        recordId: z.number().int().positive(), fields: z.array(z.string()).max(20).optional(),
      },
    },
    async ({ connectionId, model, recordId, fields }) => {
      await requireScope(identity, "odoo_get_record", "odoo:read");
      validateModel(model);
      const result = await invokeRead(
        identity, connectionId, "odoo_get_record", model, "read", [[recordId]],
        { fields: sanitizeFields(model, fields ?? []) },
      );
      return asText(result);
    },
  );

  server.registerTool(
    "odoo_request_update",
    {
      description: "Request an update to approved partner or CRM lead fields. This queues a human approval; it never writes directly to Odoo.",
      inputSchema: {
        connectionId: z.string().uuid(), model: allowedModelSchema,
        recordIds: z.array(z.number().int().positive()).min(1).max(20),
        values: z.record(z.string(), z.unknown()), reason: z.string().min(8).max(500),
      },
    },
    async ({ connectionId, model, recordIds, values, reason }) => {
      await requireScope(identity, "odoo_request_update", "odoo:write");
      validateModel(model);
      const safeValues = validateWriteValues(model, values as Record<string, unknown>);
      await getConnection(identity, connectionId);
      const approvalId = crypto.randomUUID();
      const payload = JSON.stringify({ model, recordIds, values: safeValues });
      const sealedPayload = await encryptSecret(payload, runtime.CREDENTIAL_ENCRYPTION_KEY);
      const summary = "Update " + model + " records " + recordIds.join(", ") +
        " (" + Object.keys(safeValues).join(", ") + ")";
      const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();

      await runtime.DB.prepare(
        `INSERT INTO pending_approvals
          (id, tenant_id, connection_id, requested_by, action_type, payload_ciphertext, summary, reason, status, expires_at)
         VALUES (?, ?, ?, ?, 'odoo.update', ?, ?, ?, 'pending', ?)`
      ).bind(approvalId, identity.tenantId, connectionId, identity.userId, sealedPayload, summary, reason, expiresAt).run();

      await bestEffortAudit({
        tenantId: identity.tenantId, userId: identity.userId, connectionId,
        toolName: "odoo_request_update", operation: "approval_request",
        status: "pending", recordRef: recordIds.join(","),
      });

      return asText({
        accepted: true, approvalId, summary, reason, expiresAt,
        nextStep: "A workspace owner must review this request in the Odoo MCP Gateway dashboard.",
      });
    },
  );

  return server;
}
