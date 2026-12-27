# Security Policy

## Supported versions
Security fixes are developed against the latest version on the default branch. Older versions may not receive security fixes.

## Reporting a vulnerability
Use GitHub's Private vulnerability reporting feature for this repository, or open a GitHub Security Advisory draft. Do not publish exploit details in a public issue before a fix is available.

Include the affected commit or release, impact, prerequisites, reproduction steps and any proposed mitigation. Do not include real customer data, Odoo API keys, OAuth tokens, Cloudflare Access JWTs or other secrets.

## Security expectations
- Never commit secrets or customer data.
- Use a dedicated least-privilege Odoo service user.
- Configure exact Odoo host allowlists.
- Keep Cloudflare Access policies and OAuth audiences separate for the console and consent page.
- Keep writes behind explicit human approval.
- Report tenant-boundary, authorization, SSRF, credential exposure or audit integrity defects privately.