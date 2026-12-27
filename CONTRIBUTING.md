# Contributing

Thanks for helping improve Odoo MCP Gateway.

## Before opening a pull request
1. Open or comment on an issue for substantial changes.
2. Keep changes focused and explain the security or operational effect.
3. Add tests for policy decisions, credentials, OAuth boundaries or data access.
4. Update the README or architecture docs when behavior changes.
5. Never include customer information, API keys, OAuth tokens or Cloudflare secrets.

## Development
Use Node.js 24 or newer.

    npm install
    npm run typecheck
    npm test
    npm run dev

## Security-sensitive changes
- Add negative tests, not only happy paths.
- Explain the trust boundary and failure behavior.
- Do not add generic model/method execution or bypass the field policy.
- Never log bearer tokens, API keys, encrypted payloads or Odoo record contents.
- Keep dashboard mutations same-origin.
- Document configuration and migration impacts.

## Pull request checklist
- [ ] Type checking passes.
- [ ] Unit tests pass.
- [ ] Documentation updated.
- [ ] No credentials or personal data included.
- [ ] Security impact and rollback path described.