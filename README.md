# Vondera CLI

> Build, test and release Vondera apps, themes and storefront extensions from your terminal.

The `vondera` command-line tool for developers building on the Vondera platform. This repository is public.

| | |
|---|---|
| **Type** | Developer command-line tool (public) |
| **Stack** | Node.js 20+, no runtime dependencies |
| **Install** | `npm install -g github:Vondera/Vondera-Dev-CLI` (not on npm) |
| **Main branch** | `main` |

## Quick start

```bash
npm install -g github:Vondera/Vondera-Dev-CLI
vondera --version
vondera --help
```

## Details

Build, test and ship [Vondera](https://vondera.app) apps from your terminal.

- **Start fast:** `vondera init` creates a working plugin server with signed webhooks and token checks already wired, for an app you already have or a brand-new one.
- **Test locally against a real store:** `vondera dev` sends a Test Flight store's installs, webhooks and fulfillment requests to the plugin on your machine. No deploys between changes.
- **Keep your app in git:** settings and storefront extensions live in `vondera.app.json`, and `vondera app push` shows a diff before uploading.
- **Ship from the terminal or CI:** run the publish checklist, submit for review and watch requests.

Node 20+, no dependencies.

### Install

```bash
npm install -g github:Vondera/Vondera-Dev-CLI
vondera --version
vondera --help            # all commands
vondera dev --help        # one command: options and examples
```

**Updates.** When a newer version is out, the CLI says so before running your command; run the install command again to get it. It asks GitHub at most once a day and sends nothing about you or your apps. Scripts, CI and `--json` never see the message.

To work on the CLI itself, clone the repo and run `npm link` in it.

### Quick start

```bash
vondera login              # approve this computer in the developer portal
vondera init my-plugin     # pick one of your apps, or create a new one
cd my-plugin
npm install
cp .env.example .env       # add the client secret from the portal (Credentials)
vondera dev                # runs the app and connects your Test Flight store to it
```

`init` asks which app the plugin is for:

```
Which app is this plugin for?
   1) Create a new app
   2) Order Sync  (PENDING, app_123)
   3) Stock Alerts  (PUBLISHED, app_456)
   4) Don't link an app yet
```

Choosing **Create a new app** asks for a name, a category and an icon (Enter
uses a placeholder). In scripts, pass `--app <id>` or `--create --name … --category …`.

The app comes with a page of its own: open it from the dashboard of your Test
Flight store (Apps → your app). In a second terminal, send it a signed test event:

```bash
vondera trigger orders.created
```

Not sure what to run? `vondera` alone shows a short menu for the folder you are in.

Requests show up in the `vondera dev` terminal as they arrive:

```
Tunnel  https://soft-river-1a2b.trycloudflare.com → http://localhost:3000
Reinstalled app app_123 on store store_456 (installation inst_789).
Lifecycle calls, webhooks and fulfillment for this store now reach your machine.
Requests:
14:02:11  POST /install  update  200  84ms
14:02:39  POST /webhooks/vondera  orders.created  200  12ms
```

Press Ctrl-C to stop. The store goes back to your app's own endpoints.

### Commands

#### Account

| Command | What it does |
|---|---|
| `vondera login` | Opens the developer portal so you can approve this computer. Add `--no-browser` to print the URL instead. |
| `vondera whoami` | Shows the developer account and API the CLI uses. |
| `vondera account` | Lists your own account and the developer teams you are on. |
| `vondera account use <id>` | Every later command works on that account's apps and themes. Your own id goes back. |
| `vondera logout` | Removes the saved session from this computer. |
| `vondera auth export` | Prints the saved session as one JSON line, to store as the `VONDERA_CREDENTIALS` secret in CI. See [Scripting, CI and AI agents](#scripting-ci-and-ai-agents). |
| `vondera doctor` | Read-only setup check (login, approval, API, app link, Test Flight store, plugin `.env`/port/`cloudflared`, theme files) with the command that fixes each problem. `--json` for agents; exit code 5 if a check fails. |

#### Apps

| Command | What it does |
|---|---|
| `vondera apps` / `vondera app list` | Your apps with ids, status and version. |
| `vondera app create` | Creates an app. Asks for the name, category and icon, or takes `--name`, `--category` and `--icon <file>` (png/jpg/webp under 2 MB; default is a placeholder). |
| `vondera app info` | Status, slug, client id, pricing, installs, scopes and endpoints of one app. |

Deleting or transferring an app, and revealing its client secret, stay in the
developer portal.

#### Build and test

| Command | What it does |
|---|---|
| `vondera init <folder>` | Creates a plugin server (Express + [`vondera-app-developer`](https://www.npmjs.com/package/vondera-app-developer)) for an existing app (`--app <id>`), a new one (`--create`), or one you pick in the terminal. A linked folder gets the app's settings, its client id in `.env.example`, and your Test Flight store if you have one. It also writes `AI_INSTRUCTIONS.md` (with `AGENTS.md` and `CLAUDE.md` pointing to it) for AI assistants: the rules for this plugin, what Vondera sends, tokens, scopes and what never to run. They are never uploaded. |
| `vondera dev` | Starts your app and a Cloudflare tunnel to it, and routes your Test Flight store there until you stop. |
| `vondera dev --clear` | Points the store back at your app's endpoints, if `dev` was killed before it could clean up. |
| `vondera trigger <name>` | Sends a signed test delivery: an event (`orders.created`, `products.updated`, …) or a lifecycle endpoint (`install`, `uninstall`, `form_update`, `fulfill`). `--list` shows them all. |

`dev` options:

- `--port <n>` is the port your plugin listens on (default `dev_port` in `vondera.app.json`, else 3000).
- `--store <id>` picks the Test Flight store (default `store_id`, or your only store).
- `--tunnel-url <https-url>` uses your own tunnel (ngrok and others) instead of cloudflared.

`trigger` with a store (`--store`, or `store_id` in the project file) goes to your tunnel while `vondera dev` runs. Without one, it goes to the URL saved on the app.

#### App settings

| Command | What it does |
|---|---|
| `vondera app pull` | Saves the app's settings into `vondera.app.json`. Add `--app <id>` the first time to link the folder. |
| `vondera app diff` | Lists the fields you changed locally. |
| `vondera app push` | Shows what changes, asks, then uploads only the changed sections. Add `-y` to skip the question (for CI). |

On a published app, pushed changes stay pending until you submit an update for review.

#### Storefront extensions

| Command | What it does |
|---|---|
| `vondera ext new <name>` | Writes a working block with a script to `extensions/` and declares it in `vondera.app.json`. |
| `vondera ext list` | Extensions on Vondera with their review status and draft/live versions. |
| `vondera ext pull` | Saves every extension's source to `extensions/` and declares it in `vondera.app.json`. |
| `vondera ext validate [name]` | Validates and renders a preview to `.vondera/preview-<name>.html`. |
| `vondera ext push [name]` | Creates or updates the drafts. Drafts render on your Test Flight stores. |
| `vondera ext dev <name>` | Watches the source file and validates, previews and updates the draft on every save (`--no-push` to only validate). |
| `vondera ext submit <name>` | Submits the draft for review. |
| `vondera ext retire <name>` | Stops it rendering on every store (asks first). |

A script runs in its own isolated frame and reaches the store through `window.Vondera`. It can only call
the servers listed in its entry, for example `"connect": ["https://api.example.com"]` (up to 5, `https` only).
See [Storefront JavaScript](https://developers.vondera.app/docs/reference/storefront-javascript).

An embed in the `pdp_buybox_after` slot that shows its own quantity breaks can add
`"replaces": ["quantity_offers"]` to its entry in `vondera.app.json`. Vondera then
hides its built-in quantity offers wherever that embed renders. `ext push` sends it
and `ext pull` writes it back.

#### Release

| Command | What it does |
|---|---|
| `vondera release status` | Checklist, changes waiting to be submitted, and recent review requests. |
| `vondera release publish` | First release. Checks the publish checklist, then sends the app to review. |
| `vondera release update` | Live app. Sends the changes made since the last release to review as the next patch version (1.0.1 → 1.0.2). `--notes "…"` tells the reviewer what changed. |
| `vondera release submit` | Runs `publish` or `update`, whichever the app needs. |
| `vondera release cancel <request-id>` | Withdraws a review request that is still waiting. |

Before anything is sent, the CLI shows what goes to review (version and changed
fields) and asks. It stops early, with the fix, when the checklist is
incomplete, nothing has changed, or another request is still waiting. The live
version keeps running until an update is approved.

Add `--push` to upload `vondera.app.json` first, so one command ships a change:

```bash
vondera release update --push --notes "Adds products:write for stock sync"
vondera release update --push -y --notes "Release from CI"   # no prompts
```

#### Insights

| Command | What it does |
|---|---|
| `vondera stores` | Your Test Flight stores. |
| `vondera stats` | Installs, churn, revenue and conversion for one app (`--app`, or the linked folder) or all apps. `--from`/`--to` take `YYYY-MM-DD`. |
| `vondera reviews` | Merchant reviews, 10 per page (`--page <n>`). |

### Themes

Liquid themes in Shopify's OS 2.0 layout (`layout/`, `templates/`, `sections/`, `snippets/`, `assets/`, `config/`, `locales/`).

```bash
vondera theme init my-theme --name "Aurora" --store <test-flight-store-id>
cd my-theme
vondera theme push --create --theme aurora     # creates the theme, uploads version 1 as a draft
vondera theme dev                              # syncs every save to your Test Flight store, prints a preview link
vondera theme preview                          # a fresh preview link for that copy (opens it)
vondera theme check                            # the server's theme check, the same report reviewers see
vondera theme submit --notes "First release"   # sends the newest version to Vondera's review
vondera theme open                             # the theme's page in the developer portal
vondera theme pull 3                           # writes stored version 3 into the folder (--yes to overwrite)
vondera theme package                          # <theme_id>.zip, for uploading in the portal
vondera theme categories                       # the category ids a listing can use
```

- `theme check` works for any developer account; `push`, `dev` and `submit` need an approved account.
- `theme init` copies Vondera's starter theme. It passes `theme check` as is and carries no store data. It also
  writes a `README.md` for the theme and `AI_INSTRUCTIONS.md` (with `AGENTS.md` and `CLAUDE.md` pointing to it):
  what Vondera's Liquid engine supports and the rules an AI assistant should follow. None of them are uploaded.
- The starter includes customer account pages (`templates/customers/`), newsletter and contact forms, wishlist
  hearts, line properties and a cart note. `AI_INSTRUCTIONS.md` lists what Vondera adds to theme pages by itself
  (SEO, offers, kits, personalization, reviews, "notify me", the currency picker) and the markup each form needs.
- **Right-to-left stores:** the starter sets `<html dir>` from the store language (`localization.language.iso_code`)
  and its CSS uses logical properties (`margin-inline-start`, `padding-inline`, `inset-inline-end`) instead of
  left/right, so Arabic stores mirror without extra CSS. Keep both when you build on it.
- `vondera.theme.json` holds `theme_id` and `store_id`; `--theme` and `--store` override them.
- `theme dev` never publishes anything: it writes a development copy only your preview link opens.

#### The theme's listing

What merchants see in the theme library can live in `vondera.theme.json` too:

```json
{
  "theme_id": "aurora",
  "store_id": "abc123",
  "listing": {
    "description": "A calm, image-first theme for fashion stores.",
    "thumbnail": "listing/thumbnail.png",
    "screenshots": ["listing/home.png", "listing/product.png"],
    "categories": ["fashion", "beauty"]
  }
}
```

- `theme push` sends the listing when it changed since the last push (it saves a `listing_pushed` hash in the
  file), before uploading the version. `push --create` sends it with the new theme.
- Images are https URLs or local `.png`, `.jpg`, `.webp` or `.gif` files of up to 2 MB, uploaded to Vondera's
  CDN. Keep them outside the theme folders (here `listing/`) so they aren't theme source. Up to 10 screenshots;
  the thumbnail is the library card, 3:2, at least 1200×800.
- `categories`: up to 3 ids from `vondera theme categories`.
- Fields you leave out keep their current value, so you can manage some fields here and the rest in the portal.
- There is no demo store link: merchants preview the theme live on their own store.

### The project file

Commands look for `vondera.app.json` in the current folder or any parent:

```json
{
  "app_id": "your-app-id",
  "store_id": "your-test-store-id",
  "dev_port": 3000,
  "settings": {
    "general": { "name": "Order Sync", "slug": "order-sync", "category": "productivity", "app_url": "https://…", "has_ui": true, "instructions": "" },
    "listing": { "short_description": "…", "short_description_ar": "…", "description": "…", "description_ar": "…", "name_ar": "…", "icon": "assets/icon.png", "images": [], "screenshots": [] },
    "endpoints": { "install_endpoint": "https://plugin.example.com/install", "uninstall_endpoint": "https://plugin.example.com/uninstall" },
    "scopes": [{ "scope": "orders:read", "reason": "Sync orders to your sheet" }],
    "webhooks": [{ "event": "orders.created", "url": "https://plugin.example.com/webhooks/vondera", "reason": "…" }],
    "setup_form": [],
    "pricing": { "app_type": "FREE", "pricing": {}, "trial_days": 0, "supported_countries": ["EG"] }
  },
  "extensions": [
    { "name": "Size chart", "type": "block", "target": "pdp", "source": "extensions/size-chart.liquid", "id": "extension-id" }
  ]
}
```

The app's name, short description (10 to 80 characters) and description must exist in **English and Arabic** before you can submit for review (`vondera release publish` or `update`): `general.name` with `listing.name_ar`, `listing.short_description` with `short_description_ar`, and `listing.description` with `description_ar`. Everything else is optional. Merchants and the public app store show the language they use. A text in the wrong language (Arabic in the English field, or the reverse) is rejected when you push.

- `--app` and `--store` flags override `app_id` and `store_id`.
- Listing images can be https URLs or local files (`.png`, `.jpg`, `.webp`, `.gif`). Local files are uploaded on push and replaced with their CDN URLs.
- `ext push` fills in each extension's `id` the first time it creates it.
- Commit the file. Add `.vondera/` (rendered previews) to `.gitignore`.

### How `vondera dev` works

```
Vondera ──https──▶ Cloudflare tunnel ──▶ vondera dev (logs) ──▶ your plugin on localhost
```

1. The CLI runs your project's `dev` script (`npm run dev`, or pnpm, yarn or bun by your lockfile) and waits until it listens on the port. If something already listens there, it uses that and starts nothing.
2. It starts a free [Cloudflare quick tunnel](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/do-more-with-tunnels/trycloudflare/) and a small proxy that logs each request. Bodies and headers pass through unchanged, so webhook signatures still verify.
3. It installs (or reinstalls) your app on the Test Flight store with that tunnel as its `dev_url`. For that one store, Vondera keeps your saved endpoint paths but sends every lifecycle call, webhook and fulfillment request to the tunnel, and opens your dashboard page from it. Your live users are untouched.
4. On Ctrl-C it stops your app, clears the `dev_url`, and the store goes back to your app's real endpoints.

Requirements:

- `cloudflared`. If it is not installed, the CLI offers to download Cloudflare's official build once, checks it against its published checksum and keeps it in `~/.config/vondera/bin`. Or pass `--tunnel-url` with any public https tunnel.
- Endpoint paths that your local server serves. The starter template uses `/install`, `/uninstall` and `/webhooks/vondera`.
- If the CLI is killed hard, run `vondera dev --clear`. Routing also stops when the store leaves Test Flight or the app changes owner.

### Scripting, CI and AI agents

Every command works without a person at the keyboard.

**Sign in without a browser.** Log in once on a computer you trust, then export the session and store it as a CI secret:

```bash
vondera login
vondera auth export | gh secret set VONDERA_CREDENTIALS     # or paste it into any secret store
```

In CI (or an agent's environment) set `VONDERA_CREDENTIALS` to that value. While it is set, every command uses it instead of `~/.config/vondera/credentials.json`, refreshes the short-lived token in memory, and never writes it to disk. The value is the JSON printed by `auth export` (or its base64); only `refreshToken` is required. It is the same kind of session `vondera login` creates, with the same limits (see [Security](#security)).

```yaml
# GitHub Actions
- run: npm install -g github:Vondera/Vondera-Dev-CLI
- run: vondera release update --push --yes --notes "Release from CI" --json
  env:
    VONDERA_CREDENTIALS: ${{ secrets.VONDERA_CREDENTIALS }}
```

**`--json`.** Add it to any command. Stdout then holds exactly one JSON document and nothing else; progress and log lines go to stderr (read commands print none). It never prompts: `push`, `submit`, `release …`, `retire` and other writes need `--yes`, or fail with `Not an interactive terminal: re-run with --yes to confirm.` (exit 2). `dev`, `theme dev` and `ext dev` run until stopped, so they refuse `--json`.

| Command | Document |
|---|---|
| `whoami` | `{ "name", "email", "api" }` |
| `account` | `{ "accounts": [{ "id", "name", "role", "current" }] }` |
| `apps`, `app list` | `{ "apps": [{ "id", "name", "status", "version", "category" }] }` |
| `app info` | `{ "app": { id, name, slug, status, version, scopes, … } }` |
| `app diff` | `{ "app_id", "in_sync", "changes": [{ "section", "fields": [name] }] }` |
| `app push` | `{ "pushed": [{ "section", "fields": [name] }] }` |
| `stores` | `{ "stores": [{ "id", "name", "country", "email" }] }` |
| `stats` | `{ "app_id": id\|null, "totalInstalls", "activeInstalls", "lifetimeInstalls", "totalUninstalls", "churnRate", "totalRevenue", "totalViews", "conversionRate" }` |
| `reviews` | `{ "app_id", "items": [{ "rating", "storeName", "comment", "createdAt", "edited" }], "currentPage", "totalPages", "totalItems" }` |
| `ext list` | `{ "extensions": [{ id, name, type, target, reviewStatus, draftVersion, liveVersion, … }] }` |
| `ext validate` | `{ "ok", "extensions": [{ "name", "ok", "problems": [text], "warnings": [text], "javascript_stripped" }] }` |
| `release status` | `{ "app", "pending_fields": [name], "checklist": { completedSteps, totalSteps, readyForPublish, steps: [{ field, message, completed, optional }] }, "requests": [{ id, request_type, requested_version, status, … }] }` |
| `release publish`, `update`, `submit` | `{ "request": { id, request_type, requested_version, status, … } }` |
| `theme check` | `{ "ok", "errors": [Finding], "warnings": [Finding], "hints": [Finding], "stats": { files, bytes } }` where `Finding` is `{ "file": path\|null, "line": number\|null, "message", … }`. Printed whether the check passed or not. |
| `theme list` | `{ "themes": [...] }` |
| `theme categories` | `{ "categories": [{ "id", "name" }] }` |
| `trigger <event>` | `{ "ok", "event", "store_id", "result" }` |
| `trigger --list` | `{ "lifecycle": [name], "events": [{ "event", "title" }] }` |
| `doctor` | `{ "ok", "checks": [{ id, status, detail, fix }] }` |
| `auth export` | `{ "refreshToken", "apiUrl", "portalUrl", "firebaseApiKey" }` on one line |
| `--version` | `{ "version" }` |
| anything else (`theme push`, `ext push`, `release cancel`, …) | `{ "ok": true, "result": … }` where `result` is what the command returns, or `null` |

Fields beyond the ones listed come straight from the server and may grow; read the ones you need.

**Failures.** With `--json` a failure prints one document and exits non-zero:

```json
{ "error": { "code": "NOT_LOGGED_IN", "message": "You are not logged in. Run `vondera login` …" } }
```

`code` is stable for CLI errors (`USAGE`, `CONFIRMATION_REQUIRED`, `NOT_LOGGED_IN`, `SESSION_ENDED`, `INVALID_CREDENTIALS`, `CHECK_FAILED`, `NOT_FOUND`, `FORBIDDEN`). For API errors it is the server's code (`DEVELOPER_NOT_APPROVED`, `CLI_ACTION_NOT_ALLOWED`, `MFA_REQUIRED`, …), or `HTTP_<status>`. A failed `theme check` (or a `theme push` the server refused) also carries the findings next to `error`.

**Exit codes** apply with and without `--json`:

| Code | Meaning |
|---|---|
| `0` | Success |
| `1` | Any other error (network, server error, not found, a test delivery that failed) |
| `2` | Usage: unknown command or option, missing argument, or a write that needs `--yes` |
| `3` | Not logged in, session ended or revoked, invalid `VONDERA_CREDENTIALS`, or `MFA_REQUIRED` |
| `4` | Not approved yet (`DEVELOPER_NOT_APPROVED`), action not allowed from the CLI, or an app that is not yours |
| `5` | A check failed: `theme check`, `ext validate`, a refused theme upload, or `doctor` |

Before 0.11.0 usage errors and failed checks exited with `1`; scripts that test for "non-zero" are unaffected.

### Security

- **Login:** the CLI never sees your password. You approve it in the portal (with MFA if your account has it), and the portal hands the CLI a one-hour token through `127.0.0.1` only. The CLI exchanges that for its own session.
- **Saved session:** `~/.config/vondera/credentials.json`, readable only by you (mode 600). `vondera logout` deletes it. **Sign out all sessions** in the portal ends every CLI session too.
- **Headless session (`VONDERA_CREDENTIALS`):** `vondera auth export` prints the same long-lived refresh token that `credentials.json` holds, so anything that can read the CI secret can use the developer API as you until you revoke it. It is bound by the same limits as any CLI session (the API refuses the portal-only actions below) and keeps the MFA state of the login it came from. Store it only in a secret store, never in the repo or logs, and use it only in CI jobs that need it. To revoke it, use **Sign out all sessions** in the portal, then log in and export again. There is no per-token revoke or scope yet; a [proposal](docs/scoped-cli-tokens.md) covers that.
- **Portal-only actions:** a CLI session can manage settings, extensions, Test Flight installs and review requests. It cannot reveal or rotate credentials, request payouts, change account or security settings, or delete or transfer apps. Those stay in the portal, and the API refuses them from the CLI.
- **Tunnels:** a `dev_url` must be a public https URL, and it only affects stores bound to your own Test Flight.

### Environment variables

| Variable | Default | Use |
|---|---|---|
| `VONDERA_API_URL` | `https://production.api.vondera.app/api/developers` | Staging or a local backend |
| `VONDERA_PORTAL_URL` | `https://developers.vondera.app` | Where `login` sends you |
| `VONDERA_FIREBASE_API_KEY` | Vondera's CLI key | A different Firebase project |
| `VONDERA_CONFIG_DIR` | `~/.config/vondera` | Where the session is saved |
| `VONDERA_CREDENTIALS` | (unset) | A session from `vondera auth export`, used instead of the saved file (CI, agents) |
| `VONDERA_ACCOUNT` | (unset) | The developer account to work on when you are on someone's team, instead of `vondera account use` (CI) |

Commands after `login` keep using the environment you logged in to.

### Troubleshooting

| Message | Fix |
|---|---|
| `You are not logged in` / `Your CLI session ended` | Run `vondera login`. Sessions end on **Sign out all sessions** or a password change. |
| `This action is only available in the developer portal` | Expected for credentials, payouts, account settings and app deletion. Use the portal. |
| `This needs multi-factor authentication` | Run `vondera login` again. |
| `VONDERA_CREDENTIALS is not a session` / `The session in VONDERA_CREDENTIALS ended` | Run `vondera login` on a trusted computer, then `vondera auth export` and update the secret. |
| `cloudflared is not installed` | Run `vondera dev` in a normal terminal and accept the download, `brew install cloudflared`, or pass `--tunnel-url`. |
| `Your app stopped before it was ready` | Its own error is printed just above. Fix it and run `vondera dev` again. |
| `502 … is your plugin running on port 3000?` | Start your plugin, or pass `--port`. |
| `Pick a Test Flight store with --store <id>` | You have several test stores. Pass one, or set `store_id` in `vondera.app.json`. |

### Developing the CLI

```bash
npm test    # node --test, no network
npm link    # use your checkout as `vondera`
```

| Path | Contents |
|---|---|
| `bin/vondera.js` | Argument parsing and command routing |
| `src/auth.js`, `src/api.js` | Login callback, Firebase session (saved file or `VONDERA_CREDENTIALS`), developer API client |
| `src/errors.js`, `src/json.js`, `src/output.js` | Exit codes and error classes, `--json` document shapes, JSON output |
| `src/dev.js`, `src/proxy.js`, `src/tunnel.js` | `vondera dev` |
| `src/sync.js` | `app pull / diff / push` |
| `src/apps.js`, `src/init.js` | `app create / info`, and `init` with the app picker |
| `src/ext.js`, `src/release.js`, `src/trigger.js`, `src/info.js` | The other commands |
| `src/help.js` | `--help` text for every command |
| `templates/plugin/` | What `vondera init` copies |

---

Part of the [Vondera](https://github.com/Vondera) platform. Private and internal unless the repo says otherwise.
