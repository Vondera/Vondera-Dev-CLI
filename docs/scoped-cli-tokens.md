# Proposal: scoped, revocable CLI tokens

Status: proposal. Needs a Developers-Portal page and a Backend endpoint; nothing here is built. The CLI side is small.

## Problem

CI and AI agents sign in with `VONDERA_CREDENTIALS` (CLI 0.11.0), which is a copy of a developer's own CLI session:

- **Too powerful.** It can do everything a CLI session can: edit any of the developer's apps, submit releases, push themes. A CI job that only runs `theme check` still holds all of that.
- **Hard to revoke.** The only off switch is **Sign out all sessions**, which also logs out the developer's laptop and every other pipeline.
- **Long-lived and personal.** It never expires on its own and belongs to one person's login, so it breaks when they leave, change their password, or reset MFA.
- **Not attributable.** Backend logs cannot tell a CI call from the developer's own.

## Proposal

A developer creates named tokens in the portal and gives each one only what its job needs.

### Portal: Settings → CLI tokens

- **Create:** name (e.g. "GitHub Actions: my-plugin"), scopes, optional app restriction, expiry (default 90 days, max 1 year). Needs the same MFA step-up as other security settings. The token is shown once.
- **List:** name, scopes, apps, created, last used (time and IP), expiry.
- **Revoke:** per token, effective immediately.

### Backend

- A new collection `developerTokens`: `{ id, developerId, name, hash, prefix, scopes, appIds | null, expiresAt, createdAt, lastUsedAt, revokedAt }`. Store only a SHA-256 of the token and its first 8 characters for display. Tokens look like `vdt_<random 32 bytes>`.
- Portal-only endpoints (the existing "not from a CLI session" rule applies, so a token cannot create or list tokens):
  - `POST /api/developers/cli-tokens` → `{ id, token }` (token returned once)
  - `GET /api/developers/cli-tokens`
  - `DELETE /api/developers/cli-tokens/:id`
- Auth middleware: `Authorization: Bearer vdt_…` is looked up by hash and rejected if revoked or expired. It resolves to the developer plus a scope list; each route declares the scope it needs. A token is always treated as a CLI session, so portal-only actions (reveal or rotate app credentials, payouts, account settings, deleting or transferring apps) stay refused.
- Suggested scopes: `read` (list and inspect apps, themes, stores, stats, reviews), `apps:write` (settings, extensions, Test Flight), `themes:write` (check, push, listing), `release:submit` (publish, update, cancel). `read` is implied by the others.
- An app restriction limits every call to the listed app ids and to themes the token's creator owns.
- Audit log entry per token creation and revocation, and a `lastUsedAt` update at most once a minute.

### CLI (0.12)

- `VONDERA_TOKEN=vdt_…` is sent as the bearer token directly: no Firebase refresh, no `credentials.json`. It wins over `VONDERA_CREDENTIALS` and the saved file.
- A scope or app refusal returns a stable server code (`TOKEN_SCOPE_MISSING`, `TOKEN_APP_NOT_ALLOWED`) which maps to exit code 4 and the same `--json` error document.
- `vondera auth export` keeps working for people who want a full session; docs point CI at tokens instead.

## Open questions

- Should a token keep working after the developer's MFA is reset, or be revoked with "Sign out all sessions"? Suggestion: revoked by **Sign out all sessions** and by password change, like sessions.
- Per-token rate limits, or reuse the developer's?
- Do we need an organization-owned (non-personal) token for agencies? Out of scope here; the data model above can add an `ownerType` later.

## Rollout

1. Backend: collection, endpoints, middleware, scope table, tests. Additive; no existing route changes behaviour.
2. Portal: Settings page.
3. CLI: `VONDERA_TOKEN`, error mapping, docs. Release email to developers.
4. Later: warn when `VONDERA_CREDENTIALS` is used in CI.
