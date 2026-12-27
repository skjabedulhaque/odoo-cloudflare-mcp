export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  AUTH_SERVER: {
    validateToken(resource: string, token: string): Promise<unknown>;
  };
  OAUTH_KV?: KVNamespace;
  MCP_SERVER_URL: string;
  AUTH_SERVER_URL: string;
  GATEWAY_HOSTS: string;
  ODOO_HOST_ALLOWLIST: string;
  CF_ACCESS_TEAM_DOMAIN: string;
  CF_ACCESS_AUD_CONSOLE: string;
  CF_ACCESS_AUD_AUTH: string;
  CREDENTIAL_ENCRYPTION_KEY: string;
  ISSUER?: string;
}

export interface AccessIdentity {
  subject: string;
  email: string;
  name?: string;
}

export interface AuthProps {
  userId: string;
  tenantId: string;
  email: string;
  role: "owner" | "member";
  grantedScopes: string[];
}

export interface OdooConnection {
  id: string;
  tenant_id: string;
  label: string;
  base_url: string;
  database_name: string;
  username: string;
  api_mode: "json2" | "legacy-jsonrpc";
  credential_ciphertext: string;
  status: "active" | "disabled" | "revoked";
  created_at: string;
  last_used_at: string | null;
}
