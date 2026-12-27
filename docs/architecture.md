# Architecture and trust boundaries

## Components

### Authorization Worker
- Owns OAuth metadata, client registration, token issuance, revocation and /authorize.
- Uses Cloudflare Workers OAuth Provider 1.x.
- Requires a valid Cloudflare Access identity at /authorize.
- Shows client name, publisher domain where available, redirect host, loopback warning and scopes.
- Uses the provider's browser-bound, single-use consent handle.
- Stores OAuth state in its KV binding.

### MCP resource Worker
- Exposes /mcp over Streamable HTTP.
- Uses Cloudflare Agents createMcpHandler with a fresh SDK v2 server per request.
- Validates resource-bound OAuth tokens through the authorization Worker Service Binding.
- Reads identity through getMcpAuthContext().
- Enforces scope and tool policies before calling Odoo.

### Console and D1
- Console is served from static assets on the Access-protected console hostname.
- Mutating API routes require the matching same-origin Origin header.
- D1 stores tenant/workspace records, connection metadata, encrypted credentials, approval records and minimal audit events.
- Connection and approval queries include the current tenant identifier.

## Read request flow
1. MCP client discovers the OAuth issuer after the resource challenge.
2. Browser signs in through Cloudflare Access at /authorize.
3. OAuth Provider validates client metadata, redirect URI, resource indicator and PKCE.
4. The user approves the requested scopes.
5. The provider issues a resource-bound token.
6. The MCP resource Worker validates the token over a Service Binding.
7. A tool checks scope, workspace and policy, decrypts the connection key in memory, then calls Odoo.
8. The gateway stores operation status and latency without logging Odoo record payloads.

## Write request flow
1. The MCP tool requires odoo:write.
2. Model, record IDs, writable fields and scalar values are validated.
3. The requested payload is AES-GCM encrypted and saved as pending approval.
4. A human reviews the request in the console.
5. The approval API claims the pending record before executing the Odoo write.
6. The gateway records the approval status and a minimal audit event.

The gateway and Odoo cannot participate in one distributed transaction. A runtime interruption after Odoo commits but before D1 status is finalized requires manual reconciliation; the system does not claim exactly-once writes.

## Trust boundaries
| Boundary | Threat | Control |
|---|---|---|
| MCP client → Worker | Stolen token, wrong audience, missing scope | OAuth validation, exact resource, scope checks |
| Browser → console API | Cross-site request forgery | Access JWT and same-origin Origin check |
| Browser → OAuth consent | Forged consent, XSS in client metadata, redirect abuse | One-time provider handle, escaped client values, validated redirect |
| Tenant → D1 | Cross-tenant access | Tenant ID in scoped queries |
| Gateway → Odoo | SSRF or redirects forwarding secrets | Exact hostname allowlist, HTTPS, redirects disabled |
| Tool input → Odoo | Excessive model/field access | Explicit allowlists and bounded schemas |
| D1 → credentials | Database disclosure | AES-256-GCM; key held only as Worker Secret |

## Data classification
- Worker Secrets: encryption key, OAuth signing configuration and Access settings.
- OAuth Provider KV: authorization state, tokens and client records managed by the provider.
- D1: connection metadata, encrypted Odoo credentials, encrypted pending write payloads, approval metadata and minimal audit metadata.
- Audit exclusions: API keys, bearer tokens, record bodies, prompt text and write payload values.

## Initial tenancy boundary
The first workspace model maps one Cloudflare Access subject to one workspace. It isolates individual identities but does not yet implement organization membership, invitations or team RBAC. Do not treat this release as a complete collaborative tenancy system.

## Readiness and external dependencies

`GET /health` is a liveness endpoint. `GET /health/ready` is a configuration/readiness endpoint: it checks the D1 binding, authorization Service Binding, resource/issuer URLs, Access settings, encryption-key format and Odoo host allowlist. It deliberately does not make a real Odoo request. The dashboard's connection-test action performs the tenant-specific Odoo read after a user configures their own connection.
