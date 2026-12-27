## Summary

Describe the change and the user-facing reason.

## Validation

- [ ] `npm run doctor`
- [ ] `npm run typecheck`
- [ ] `npm test`
- [ ] `npm run test:worker`
- [ ] `npm run build:dry-run`

## Security review

- [ ] No credentials, tokens, personal data, or production records are included.
- [ ] Tenant scoping and OAuth scopes are preserved.
- [ ] Odoo model/field/domain policy is preserved or intentionally updated with tests.
- [ ] Write operations remain behind the approval flow.

## Documentation

- [ ] README or architecture docs updated where needed.
- [ ] Configuration and migration impact described.
- [ ] Known limitations documented.
