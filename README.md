# Odoo MCP Gateway

[![CI](https://github.com/skjabedulhaque/odoo-cloudflare-mcp/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/skjabedulhaque/odoo-cloudflare-mcp/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

**A self-hosted, Cloudflare-native Model Context Protocol (MCP) gateway for Odoo ERP.**

Connect MCP-compatible AI clients to a controlled subset of Odoo through an OAuth 2.1-protected gateway. The project focuses on secure credential storage, scoped ERP access, human-reviewed writes, and auditable operations.

It is designed for teams that want to connect their own Odoo instance. The repository's CI uses synthetic credentials, mocked Odoo responses, and Cloudflare's local Workers runtime; it does not require access to a live Odoo account.

## What it provides

- **MCP over Streamable HTTP** on Cloudflare Workers.
- **OAuth 2.1 authorization** with PKCE, resource-bound tokens, and a separate authorization Worker.
- **Cloudflare Access** for the administration console and authorization consent page.
- **Encrypted connection credentials** using AES-256-GCM before persistence in D1.
- **Scoped Odoo tools** with explicit model, field, filter, and result-size policies.
- **Human-reviewed write requests**: MCP tools queue changes; a console operator reviews the proposed values before execution.
- **Audit events** for tool execution, status, latency, and approval activity.
- **Two Odoo API adapters**: JSON-2 and request-scoped legacy JSON-RPC.
- **Self-validation** with a configuration doctor, mocked Odoo contract tests, local D1 migration tests, Worker-runtime tests, and dry-run builds.

## Current tool catalogue

| MCP tool | Purpose | Required scope |
|---|---|---|
| `gateway_whoami` | Show the authenticated workspace identity and granted scopes | Valid gateway token |
| `odoo_list_connections` | List active connections without returning secrets | `odoo:read` |
| `odoo_search_records` | Search approved Odoo records | `odoo:read` |
| `odoo_get_record` | Read an approved record by ID | `odoo:read` |
| `odoo_request_update` | Queue a change for human approval | `odoo:write` |

The initial model allowlist contains:

- `res.partner`
- `crm.lead`

This is an intentionally narrow first release. Arbitrary Odoo model/method execution and server-side Python are not exposed. Field and domain policies live in `src/lib/policy.ts`.

## Architecture

The deployment uses two Workers and a D1 database:

1. **Authorization Worker** — OAuth issuer, client registration, consent, token issuance, and revocation.
2. **Resource Worker** — validates resource-bound tokens, serves the MCP endpoint, enforces scopes and tool policy, and calls Odoo.
3. **Admin console** — Access-protected interface for Odoo connections, approvals, and gateway activity.
4. **D1 and KV** — D1 stores tenant-scoped connection metadata, encrypted credentials, pending approvals, and audit events; KV stores OAuth Provider state.

See [docs/architecture.md](docs/architecture.md) for request flows and trust boundaries.

### Hostname layout

| Hostname | Purpose | Access configuration |
|---|---|---|
| `mcp.example.com` | MCP resource endpoint | OAuth bearer token; no interactive Access gate |
| `auth.example.com` | OAuth issuer and consent page | Protect only `/authorize` with Access |
| `console.example.com` | Admin console and API | Protect the full hostname with Access |

Use separate Cloudflare Access application audiences for the console and authorization page.

## Validate locally — no real Odoo credentials

Requirements: Node.js 24+, npm, and a supported local environment for Cloudflare Workers testing.

```bash
git clone https://github.com/skjabedulhaque/odoo-cloudflare-mcp.git
cd odoo-cloudflare-mcp
npm install

# Validate the repository's Wrangler configuration template
npm run doctor

# Run all local checks: typecheck, mocked Odoo tests,
# local Workerd/D1 tests, and both Worker dry-run builds
npm run check
```

The test suites use synthetic values only. They verify request construction, JSON-2 and legacy RPC adapter behaviour, rejection cases, the actual Worker entry point, the D1 migration, readiness checks, and whether both Workers can be bundled.

Read [docs/testing.md](docs/testing.md) for detailed test coverage and troubleshooting.

## Deploy your own gateway

A repository user supplies their own Cloudflare resources and Odoo connection:

1. Create the D1 database and OAuth KV namespace.
2. Configure the MCP, authorization, and console hostnames.
3. Set the Cloudflare Access team domain and separate Access audiences.
4. Add exact Odoo DNS hostnames to `ODOO_HOST_ALLOWLIST`.
5. Store a unique 32-byte `CREDENTIAL_ENCRYPTION_KEY` as a Worker Secret. Do not put it in plain Wrangler variables or commit it.
6. Run the strict configuration check and deploy the authorization Worker before the resource Worker.

```bash
npm run doctor:strict
npm run deploy:stack
```

After deployment, open `/health/ready`. This checks runtime configuration and D1 availability; it does not contact Odoo.

Then add the user's own Odoo connection in the console and select **Test connection**. That live check uses the supplied credentials and requests a limited partner read. It validates that specific Odoo instance, bot-user permissions, API mode, and network path.

### Odoo API compatibility

- **Odoo 19+**: JSON-2. External API availability depends on the Odoo plan; consult the [official Odoo external API documentation](https://www.odoo.com/documentation/19.0/developer/reference/external_api.html).
- **Older compatible deployments**: legacy JSON-RPC. Session cookies are created per request and are not shared between calls.

Use a dedicated Odoo bot account with the minimum required permissions. Rotate Odoo API keys according to Odoo's current documentation.

## Security

Please do not report vulnerabilities in public issues. Follow [SECURITY.md](SECURITY.md) and use GitHub's private vulnerability reporting where available.

Security-related implementation details are documented in [docs/architecture.md](docs/architecture.md). Never paste API keys, OAuth tokens, Access JWTs, customer records, or unredacted production logs into issues or pull requests.

## Current limitations

This release is a constrained gateway foundation, not a complete implementation of every Odoo application:

- The initial model catalogue is limited to partners and CRM leads.
- The current workspace mapping isolates one Cloudflare Access identity per workspace; organization invitations and team RBAC are not yet implemented.
- Approval is a human confirmation flow, not yet a two-person separation-of-duties system.
- Odoo and D1 cannot share a distributed transaction. A Worker interruption after Odoo commits but before D1 records completion can require manual reconciliation; exactly-once writes are not claimed.
- AI model token/cost accounting is not included. The dashboard reports gateway-observed requests, outcomes, and latency.

## Contributing

Issues and pull requests are welcome. Before proposing a substantial change, read [CONTRIBUTING.md](CONTRIBUTING.md). Security-sensitive changes should include negative tests and explain their trust-boundary impact.

## License

MIT. See [LICENSE](LICENSE).
