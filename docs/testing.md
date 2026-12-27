# Local and CI validation

The repository is designed so contributors can validate the gateway without Odoo credentials, a Cloudflare account, or a production tenant.

## Quick checks

Use Node.js 24 or newer:

    npm install
    npm run doctor
    npm run typecheck
    npm test
    npm run build:dry-run

Or run all four in sequence:

    npm run check

The configuration doctor validates both Wrangler files, Worker names and entry points, custom-domain relationships, the OAuth Service Binding, D1/KV bindings, static assets and local encryption-key format. In normal mode, account-specific placeholders are reported as setup warnings. Before deployment, run:

    npm run doctor:strict

Strict mode fails until the D1 ID, OAuth KV ID, Cloudflare Access team/audiences and Odoo host allowlist are supplied. It never prints secret values.

## Mock Odoo contract tests

tests/odoo.test.ts replaces fetch with deterministic mock Odoo responses. It verifies:

- JSON-2 URL, bearer header, database header and named request-body mapping.
- JSON-2 update payload mapping (ids and vals).
- Safe handling of upstream HTTP errors.
- Legacy JSON-RPC authentication and a fresh session cookie for every call.
- Rejection of malformed session IDs before they can enter a Cookie header.
- No network call for revoked connections.

These tests do not contact an Odoo server and do not use real API keys. They verify the gateway request contract and safety behaviour—not the permissions, installed modules, custom fields, Odoo edition, or network policy of a future user's database.

## Worker bundle validation

npm run build:dry-run asks Wrangler to bundle both Workers without publishing them. This catches bundling, Wrangler configuration, and asset errors without requiring a Cloudflare API token.

The GitHub Actions workflow runs the doctor, generated Worker type checks, unit/contract tests and both dry-run builds on pushes and pull requests.

## What a repository user tests with their own Odoo

After deploying their own Cloudflare resources and adding an Odoo connection in the console, the user runs Test connection. The gateway performs a bounded read of res.partner requesting only id and name. The result confirms that the configured endpoint, API mode, credential and bot-user permissions work together for that database.

A successful mock test is not a substitute for this live check. For Odoo 19 JSON-2, external API availability depends on the Odoo plan; Odoo documents that it is available on Custom plans and API keys have a maximum three-month lifetime: https://www.odoo.com/documentation/19.0/developer/reference/external_api.html.

## Troubleshooting guide

| Symptom | Likely cause |
|---|---|
| Doctor says D1/KV ID missing | Create the Cloudflare resource and copy its ID into the matching Wrangler config. |
| health/ready returns 503 | One or more required Worker values/bindings are absent; inspect the boolean checks, not secrets. |
| Connection test returns 401/403 | API key is invalid/expired, external API plan is unavailable, or the Odoo bot lacks read access. |
| Connection test returns 404 | Incorrect Odoo base path, database routing, or API mode. |
| JSON-2 endpoint fails on older Odoo | Choose the legacy JSON-RPC compatibility mode supported by that Odoo version. |
| Worker rejects the Odoo URL | Use HTTPS and add the exact hostname (without scheme, path, port or wildcard) to ODOO_HOST_ALLOWLIST. |
| Legacy calls fail authentication | Confirm database, bot username and API key; legacy session IDs are intentionally not reused. |


## Runtime readiness check

After deploying the Workers, open `/health/ready`. A 200 response means the gateway's required runtime configuration, D1 connectivity and authorization Service Binding are present. A 503 response includes only boolean check results. This endpoint does not contact Odoo; the tenant's own connection test is separate.


## Cloudflare Workers runtime tests

The separate `vitest.worker.config.ts` suite uses `@cloudflare/vitest-plugin` and runs the gateway entry point in a local workerd runtime. It provisions an isolated local D1 binding, applies the actual SQL migration with `applyD1Migrations`, and verifies:

- The live `/health` handler and standard security headers.
- The migrated D1 tables exist in a real local SQLite-backed D1 binding.
- `/health/ready` succeeds when synthetic configuration and D1 are available.
- `/health/ready` fails closed for an unsafe wildcard Odoo host allowlist and does not return configuration secrets.

Run it with `npm run test:worker`. It is fully local and uses synthetic values only. Cloudflare documents this test plugin as its recommended Workers/Pages testing path; it runs tests in a local Workers runtime and simulates D1, KV and service bindings. See [Cloudflare Vitest integration](https://developers.cloudflare.com/workers/testing/vitest-integration/) and [configuration](https://developers.cloudflare.com/workers/testing/vitest-integration/configuration/).
