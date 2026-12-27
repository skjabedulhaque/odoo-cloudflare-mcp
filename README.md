# Odoo MCP Gateway

Security-first, Cloudflare-native Model Context Protocol gateway for Odoo.

V2 replaces the Express server and shared Odoo session model with split Workers: an OAuth authorization service, an OAuth-protected MCP resource server, D1 storage and an Access-protected admin console.

> V2 is an initial, deliberately constrained security foundation. It is not a drop-in port of every legacy tool. Test against a non-production Odoo database before production use.

## Capabilities
- Cloudflare Workers and MCP SDK v2 over Streamable HTTP.
- OAuth 2.1 authorization, PKCE validation, browser-bound consent and resource-bound tokens.
- Cloudflare Access JWT verification for the console and authorization page using separate audiences.
- AES-256-GCM encryption for Odoo API keys and pending write payloads.
- Workspace-scoped D1 connections, approval records and minimal audit events.
- Strict model, field, domain, operation and result-size allowlists.
- Human approval for all Odoo writes.
- Odoo JSON-2 and per-request legacy JSON-RPC.
- Operational console for request volume, outcomes, latency, connections, approvals and audit activity.

## Initial MCP tools
| Tool | Purpose | Scope |
|---|---|---|
| gateway_whoami | Authenticated workspace and scopes | Valid token |
| odoo_list_connections | List active connections without secrets | odoo:read |
| odoo_search_records | Search approved records | odoo:read |
| odoo_get_record | Read one approved record | odoo:read |
| odoo_request_update | Queue an update for approval | odoo:write |

Only res.partner and crm.lead are enabled initially. See src/lib/policy.ts for field and filter allowlists. Arbitrary model/method execution and server-side Python are not exposed.

## Deployment hostnames
- mcp.example.com: MCP endpoint; do not put an interactive Cloudflare Access login in front of it.
- auth.example.com: OAuth issuer; protect only /authorize with Cloudflare Access.
- console.example.com: admin console and API; protect the whole hostname with Cloudflare Access.

Use separate Cloudflare Access AUD values for the console and consent page. Configure MCP_SERVER_URL, AUTH_SERVER_URL, GATEWAY_HOSTS, ODOO_HOST_ALLOWLIST, CF_ACCESS_TEAM_DOMAIN, CF_ACCESS_AUD_CONSOLE, CF_ACCESS_AUD_AUTH and ISSUER in the respective Wrangler configurations.

## Setup
Requirements: Cloudflare Workers, D1, KV, Access, a Cloudflare-managed domain, Node.js 24+, and an Odoo bot user with least-privilege access.

1. Install dependencies with npm install.
2. Create the D1 database with wrangler d1 create odoo-gateway and the OAuth KV namespace with wrangler kv namespace create OAUTH_KV.
3. Copy the D1 ID to wrangler.jsonc and the KV namespace ID to wrangler.auth.jsonc.
4. Set a unique 32-byte key as CREDENTIAL_ENCRYPTION_KEY using wrangler secret put. Generate it with openssl rand -hex 32. Never commit it or .dev.vars.
5. Apply migrations with npm run db:migrate:remote.
6. Deploy the authorization Worker first with npm run deploy:auth, then deploy the MCP/console Worker with npm run deploy.

Add an Odoo connection in the console. Its HTTPS hostname must be explicitly listed in ODOO_HOST_ALLOWLIST. API keys are encrypted before D1 storage and never returned to the browser.

## Odoo API compatibility
Odoo 19+ uses JSON-2. The Odoo external API is plan-dependent; its documentation states that JSON-2 API access requires the Custom plan and API keys have a maximum three-month lifetime: https://www.odoo.com/documentation/19.0/developer/reference/external_api.html. Compatible older deployments can use request-scoped legacy JSON-RPC sessions.

## Telemetry
The dashboard reports gateway-observed tool requests, outcomes, latency and approval activity. It does not invent model token counts, AI provider names or token costs; those require trusted telemetry from the MCP client or provider.

## Development
Run npm run typecheck and npm test. CI checks type safety and unit tests on pull requests.

## Current V2 boundaries
Team invitations and workspace RBAC, additional Odoo model catalogues, key rewrapping/automatic rotation, exactly-once distributed writes and AI token accounting are future milestones. The current workspace isolation model maps one Cloudflare Access identity to one workspace. Add capabilities behind explicit policy, tests and migrations.

MIT License. See LICENSE.
## Validate before deployment

The repository includes a configuration doctor and mock Odoo contract tests. No live Odoo API key is needed to run them.

    npm install
    npm run doctor
    npm run check

Before deploying to your own Cloudflare account, configure D1, the OAuth KV namespace, Access audiences, custom hostnames, the encryption Worker Secret and ODOO_HOST_ALLOWLIST, then run:

    npm run doctor:strict
    npm run deploy:stack

The dry-run build bundles both Workers without publishing them. The GitHub Actions workflow runs this along with TypeScript and mock Odoo tests.

See [docs/testing.md](./docs/testing.md) for offline coverage and the live check a repository user performs with their own Odoo. The console's **Test connection** button validates that user's actual Odoo endpoint and read permissions. No real Odoo credentials are committed or used by CI.


## Runtime readiness

The public `/health` endpoint is a liveness check. `/health/ready` also checks required runtime bindings, Access configuration, the encryption-key format, the Odoo hostname allowlist and a D1 query. It reports only boolean check results, not configuration or secret values. A 503 means the deployment still needs configuration; it does not contact Odoo.


## Cloudflare runtime tests

In addition to the fast Node.js unit suite, `npm run test:worker` starts the actual Worker entry point in Cloudflare's local workerd/Miniflare runtime, applies the repository D1 migration to a disposable local D1 database, and checks liveness and readiness routes with synthetic bindings. `npm run check` and GitHub Actions run both suites plus dry-run bundles for both Workers. These tests do not use a real Odoo instance or account credentials.
