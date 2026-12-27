# Changelog

## 2.0.0 — Security-first foundation
- Replace the Express/Node runtime with Cloudflare Workers.
- Add split OAuth authorization and MCP resource Workers.
- Add Cloudflare Access identity validation for console and consent page.
- Add AES-256-GCM encrypted Odoo credentials and approval payloads.
- Add tenant-scoped D1 connection, approval and audit records.
- Add allowlisted partner/CRM read tools and human-reviewed update requests.
- Add Odoo JSON-2 and per-request legacy JSON-RPC adapters.
- Add the operations console and CI baseline.

This release has a constrained tool catalogue. Not every legacy tool has been ported.

## 2.0.1 — Self-validating developer release

- Add configuration doctor for Worker routes, bindings, domains, Access audiences and Odoo hostname allowlists.
- Add deterministic mock Odoo JSON-2 and legacy JSON-RPC contract tests.
- Add Cloudflare workerd integration tests for the Worker entry point, local D1 migrations and readiness endpoint.
- Add two-Worker Wrangler dry-run build to the developer check and CI pipeline.
- Show decrypted approval proposal details to the authenticated workspace console before enabling approval.
- Improve readiness checks, legacy session ID validation and safe error responses.
- Preserve Odoo reverse-proxy base paths and reject malformed host allowlists.
