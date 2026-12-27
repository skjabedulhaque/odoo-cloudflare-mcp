import type { Env } from "../types";

export interface AuditInput {
  tenantId: string;
  userId: string;
  connectionId?: string | null;
  toolName: string;
  operation: string;
  status: "success" | "error" | "blocked" | "pending";
  latencyMs?: number;
  recordRef?: string | null;
  errorCode?: string | null;
}

export async function writeAudit(env: Env, event: AuditInput): Promise<void> {
  await env.DB.prepare(
    \`INSERT INTO audit_events
      (id, tenant_id, user_id, connection_id, tool_name, operation, status, latency_ms, record_ref, error_code)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)\`
  ).bind(
    crypto.randomUUID(),
    event.tenantId,
    event.userId,
    event.connectionId ?? null,
    event.toolName,
    event.operation,
    event.status,
    Math.max(0, Math.round(event.latencyMs ?? 0)),
    event.recordRef ?? null,
    event.errorCode ?? null,
  ).run();
}
