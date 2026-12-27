import type { AccessIdentity, Env } from "../types";

export async function ensureTenant(env: Env, identity: AccessIdentity): Promise<string> {
  const tenantId = identity.subject;
  await env.DB.prepare(
    \`INSERT INTO tenants (id, name, owner_user_id)
     VALUES (?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET name = excluded.name\`
  ).bind(tenantId, identity.name ?? identity.email, identity.subject).run();

  await env.DB.prepare(
    \`INSERT INTO tenant_members (tenant_id, user_id, role)
     VALUES (?, ?, 'owner')
     ON CONFLICT(tenant_id, user_id) DO NOTHING\`
  ).bind(tenantId, identity.subject).run();

  return tenantId;
}
