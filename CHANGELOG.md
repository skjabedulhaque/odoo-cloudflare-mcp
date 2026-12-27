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