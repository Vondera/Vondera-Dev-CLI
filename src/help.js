export const HELP = `Vondera CLI: build, test and ship Vondera apps.

Usage: vondera                      A short menu for the folder you are in
       vondera <command> [options]
       vondera <command> --help     Details, options and examples for one command

Account
  login                     Sign in through the developer portal (browser)
  logout                    Remove the saved session from this computer
  whoami                    Show the signed-in developer
  account                   Your own account and the teams you are on
  account use <id>          Work on that account from now on
  doctor                    Check your setup and print the command that fixes each problem
  auth export               Print the session for CI (VONDERA_CREDENTIALS)

Apps
  apps                      Your apps and their ids (also: app list)
  app create                Create a new app
  app info                  Status, ids, endpoints and scopes of one app

Build
  init <folder>             Create a plugin for an existing or a new app
  dev                       Run your plugin and connect a Test Flight store to it
  trigger <event|endpoint>  Send a signed test delivery (orders.created, install, ...)

App settings (vondera.app.json)
  app pull                  Save the app's settings to vondera.app.json
  app diff                  Show local changes not on Vondera yet
  app push                  Upload changed settings

Storefront extensions
  ext new <name>            Start a block with a script in extensions/
  ext list                  Extensions on Vondera and their review status
  ext pull                  Save every extension's source to extensions/
  ext validate [name]       Validate and render a preview to .vondera/
  ext push [name]           Create or update drafts from vondera.app.json
  ext dev <name>            Re-validate and update the draft on every save
  ext submit <name>         Submit an extension for review
  ext retire <name>         Stop an extension rendering everywhere

Themes (vondera.theme.json)
  theme init <folder>       Start a theme from Vondera's starter theme
  theme dev                 Sync every save to your Test Flight store's development copy
  theme check               Run the server's theme check and print the report
  theme push                Upload the folder as a new draft version
  theme list                Your themes, live versions and review status
  theme listing             Update a theme's store listing (no new version)
  theme categories          Category ids a theme listing can use
  theme open                Open the theme in the developer portal
  theme preview             Print and open a preview link for your development copy
  theme submit [version]    Submit a draft version for review
  theme pull [version]      Download a stored version into the folder
  theme package [file]      Zip the theme for upload in the portal

Release
  release status            Checklist, unsubmitted changes and review requests
  release publish           Submit the first release for review
  release update            Submit a live app's changes as the next version
  release submit            Publish or update, whichever the app needs
  release cancel <id>       Withdraw a waiting review request

Insights
  stores                    Your Test Flight stores
  stats                     Installs, revenue and churn
  reviews                   Merchant reviews

Global options
  --app <id>                App to act on (default: app_id in vondera.app.json)
  -y, --yes                 Skip confirmation prompts
  --json                    One JSON document on stdout, never prompts (scripts, CI, AI agents)
  -v, --version             Print the CLI version
  -h, --help                Show help

Exit codes
  0 ok   1 error   2 usage (also: re-run with --yes)   3 not logged in
  4 not approved / not allowed in the CLI   5 check or validation failed

Environment
  VONDERA_CREDENTIALS       A session from \`vondera auth export\`, instead of \`vondera login\` (CI)
  VONDERA_ACCOUNT           Account id to work on, instead of \`vondera account use\` (CI)
  VONDERA_API_URL, VONDERA_PORTAL_URL, VONDERA_FIREBASE_API_KEY  point at staging or a local backend`;


const APP_OPTION = '  --app <id>          App to act on (default: app_id in vondera.app.json)';

export const COMMAND_HELP = {
  login: `Usage: vondera login [--no-browser]

Opens the developer portal so you can approve this computer, then saves a
session to ~/.config/vondera/credentials.json (readable only by you).

Options
  --no-browser        Print the approval URL instead of opening it

Examples
  vondera login
  VONDERA_API_URL=https://staging.example/api/developers vondera login`,

  logout: `Usage: vondera logout

Removes the saved session from this computer. To end every session, use
"Sign out all sessions" in the developer portal.`,

  whoami: `Usage: vondera whoami

Shows the developer account and API the CLI is signed in to.

--json: { "name", "email", "api", "account" }; account is null on your own account`,

  account: `Usage: vondera account [use <id>]

Lists your own account and the developer teams you are on, with your role. The
one in use is marked with *.

  account use <id>    Every later command works on that account's apps and
                      themes. Your own id goes back to your own account.

What you can do there depends on your role: the owner sets it in the portal
under Settings, Team. In CI set VONDERA_ACCOUNT to the account id instead.

--json: { "accounts": [{ "id", "name", "role", "current" }] }`,

  doctor: `Usage: vondera doctor

Read-only setup check. Prints one line per check (✓ ok, ! warning, ✗ failed,
- skipped) with the command that fixes it: Node version, login, developer
approval, API, vondera.app.json and app_id, Test Flight store, and, where they
apply, the plugin's .env, package.json, local port and cloudflared, or the
theme's required files and theme_id. Nothing is changed. Exit code 5 when any
check fails (see \`vondera --help\`), otherwise 0.

--json: { "ok", "checks": [{ "id", "status": "ok|warn|fail|skip", "detail", "fix" }] }`,

  auth: `Usage: vondera auth export

Headless sign-in for CI and AI agents, which cannot approve a browser prompt.

  export              Print the saved session as one JSON line on stdout

Run \`vondera login\` on a computer you trust, then store the output as a secret
named VONDERA_CREDENTIALS. When that variable is set, every command uses it
instead of ~/.config/vondera/credentials.json and never writes it to disk.

  vondera auth export | gh secret set VONDERA_CREDENTIALS

It is a long-lived session of yours: anyone holding it can use the developer
API as you, with the same limits as any CLI session (no credential reveal or
rotation, payouts, account settings or app deletion). Treat it like a password.
To revoke it, use "Sign out all sessions" in the developer portal; then log in
and export again. Unset the variable on machines that should not have access.

Value: the JSON from \`export\`, or its base64. Only "refreshToken" is required.`,

  init: `Usage: vondera init <folder> [--app <id> | --create] [options]

Creates a plugin server (Express + vondera-app-developer) with install,
uninstall and signed-webhook routes and a page for the merchant's dashboard,
linked to an app:

  --app <id>          Use an app you already have (checked against your account)
  --create            Create a new app (--name, --category, --icon)
  (neither)           Pick an app or create one; in scripts, nothing is linked

A linked folder gets the app's settings in vondera.app.json, its client id in
.env.example, and your Test Flight store if you have exactly one. It also writes
AI_INSTRUCTIONS.md (with AGENTS.md and CLAUDE.md pointing to it) for AI
assistants; they are never uploaded.

Options
  --name <text>       New app's name (default: the folder name)
  --category <key>    New app's category (asked for in a terminal)
  --icon <file>       New app's icon, png/jpg/webp under 2 MB (default: placeholder)
  --store <id>        Test Flight store for dev and trigger

Examples
  vondera init my-plugin
  vondera init my-plugin --app abc123
  vondera init order-sync --create --category automation --icon ./icon.png`,

  dev: `Usage: vondera dev [--app <id>] [--store <id>] [--port <n>] [--tunnel-url <url>]
       vondera dev --clear

Starts your plugin (the \`dev\` script in package.json, unless something already
listens on the port) and a Cloudflare tunnel to it, then routes one Test Flight
store's installs, webhooks, fulfillment and dashboard page to it. Requests are
logged as they arrive. Ctrl-C stops everything and points the store back at your
app's own endpoints.

Options
${APP_OPTION}
  --store <id>        Test Flight store (default: store_id, or your only store)
  --port <n>          Port your plugin listens on (default: dev_port, else 3000)
  --tunnel-url <url>  Use your own public https tunnel instead of cloudflared
  --clear             Only restore the store (if dev was killed before cleanup)

The tunnel needs cloudflared. If it is not installed, vondera offers to download
Cloudflare's official build and checks it before use.

Examples
  vondera dev
  vondera dev --port 8080 --store abc123
  vondera dev --clear`,

  trigger: `Usage: vondera trigger <event|endpoint> [--store <id>]
       vondera trigger --list

Sends a signed test delivery from Vondera. Events: orders.created,
products.updated, ... Lifecycle endpoints: install, uninstall, form_update,
fulfill. Payment events (charge.paid, subscription.started, ...) go to the
payment_webhook url saved in vondera.app.json. With a store (--store, or store_id in vondera.app.json) it goes to
that store's dev tunnel while \`vondera dev\` runs; otherwise to the app's saved URL.

Options
${APP_OPTION}
  --store <id>        Send to this Test Flight store's dev tunnel
  --list              List every event and endpoint

Examples
  vondera trigger orders.created
  vondera trigger install --store abc123

--json: { "ok", "event", "store_id", "result" } (exit 1 when the delivery failed)
        --list: { "lifecycle": [names], "events": [{ "event", "title" }], "payment_events": [names] }`,

  app: `Usage: vondera app <command> [options]

Manage apps:
  list                Your apps with ids and status (same as \`vondera apps\`)
  create              Create an app (asks for anything missing)
  info                Status, slug, client id, scopes and endpoints of one app

Keep settings (general, listing, endpoints, scopes, webhooks, setup form,
pricing with plans and usage pricing, payment webhook) in vondera.app.json:
  pull                Save the settings from Vondera into vondera.app.json
  diff                List the fields you changed locally
  push                Show the changes, confirm, upload only changed sections

Listing images may be https URLs or local files; local files are uploaded.
On a published app, pushed changes stay pending until \`vondera release submit\`.
Deleting or transferring an app stays in the developer portal.

Options
${APP_OPTION}
  --name <text>       With create: the app's name
  --category <key>    With create: its category
  --icon <file>       With create: png/jpg/webp under 2 MB (default: placeholder)
  -y, --yes           With push: do not ask (for CI)

Examples
  vondera app create --name "Order Sync" --category automation
  vondera app info --app abc123
  vondera app pull --app abc123
  vondera app push -y

--json (push needs --yes; it never prompts)
  app list   { "apps": [...] }, same as \`vondera apps\`
  app info   { "app": { id, name, slug, status, version, scopes, … } }
  app diff   { "app_id", "in_sync", "changes": [{ "section", "fields": [names] }] }
  app push   { "pushed": [{ "section", "fields": [names] }] }`,

  ext: `Usage: vondera ext <command> [name] [options]

Storefront extensions declared under "extensions" in vondera.app.json.

  new <name>          Write a working block with a script to extensions/ and declare it
  list                Extensions on Vondera with review status and versions
  pull                Save every extension's source to extensions/ and declare it
  validate [name]     Validate and render .vondera/preview-<name>.html
  push [name]         Create or update drafts (they render on Test Flight stores)
  dev <name>          On every save: validate, preview and update the draft
  submit <name>       Submit the draft for review
  retire <name>       Stop it rendering on every store (asks first)

Options
${APP_OPTION}
  --no-push           With dev: validate and preview only
  -y, --yes           With retire: do not ask

A script runs in its own frame. List the servers it calls or loads code from in the extension's entry:
  "connect": ["https://api.example.com"]

Examples
  vondera ext new "Coupon code"
  vondera ext pull
  vondera ext dev "Size chart"
  vondera ext submit "Size chart"

--json
  ext new       { "ok": true }
  ext list      { "extensions": [{ id, name, type, target, reviewStatus, draftVersion, liveVersion, … }] }
  ext validate  { "ok", "extensions": [{ "name", "ok", "problems": [text], "warnings": [text], "javascript_stripped" }] }
                (exit 5 when something is invalid)
  ext dev is not available with --json. retire needs --yes.`,

  release: `Usage: vondera release <command> [options]

  status              Checklist, unsubmitted changes and recent review requests
  publish             First release: checks the checklist, then sends the app to review
  update              Live app: sends the changes waiting since the last release
                      for review as the next patch version (1.0.1 → 1.0.2)
  submit              Runs publish or update, whichever the app needs
  cancel <id>         Withdraw a review request that is still waiting

Before submitting, the CLI shows what goes to review and stops early when the
checklist is incomplete, nothing changed, or another request is still waiting.
The live version keeps running until an update is approved.

Options
${APP_OPTION}
  --push              Upload vondera.app.json first (same as \`vondera app push\`)
  --notes <text>      With update: what changed, for the reviewer
  -y, --yes           Do not ask (for CI)

Examples
  vondera release status
  vondera release publish
  vondera release update --notes "Adds products:write for stock sync"
  vondera release update --push -y --notes "Release from CI"
  vondera release cancel abc123

--json (publish, update, submit and cancel need --yes; they never prompt)
  status    { "app", "pending_fields": [names], "checklist": { completedSteps, totalSteps,
            readyForPublish, steps: [{ field, message, completed, optional }] }, "requests": [...] }
  publish / update / submit   { "request": { id, request_type, requested_version, status, … } }`,

  theme: `Usage: vondera theme <command> [options]

Liquid themes (Shopify OS 2.0 layout). The folder's vondera.theme.json holds
"theme_id", "store_id" (a Test Flight store) and, optionally, "listing":
  "listing": { "description": "…", "thumbnail": "listing/thumbnail.png",
               "screenshots": ["listing/home.png"], "categories": ["fashion"],
               "storeSizes": ["one-product"] }
"storeSizes" is optional: any of one-product, small, large.
Images are https URLs or local .png/.jpg/.webp/.gif files (2 MB each), uploaded
by push when the listing changed. Fields you leave out keep their current value.

  init <folder>       Copy Vondera's starter theme into a new folder, renamed
                      (--name), with a README.md and AI_INSTRUCTIONS.md for AI
                      assistants. It passes the check as is and handles RTL:
                      <html dir> follows the store language, CSS uses logical
                      properties (margin-inline-start, not margin-left)
  dev                 Sync the folder to a development copy on your Test Flight
                      store, then every saved or deleted file
  check               Upload to the server's theme check and print the report
  push                Upload the folder as a new draft version (shows the check),
                      and the listing when it changed
  listing             Send only the listing (description, thumbnail,
                      screenshots, categories, store sizes), no new version; --force sends
                      it even when unchanged
  list                Your themes with status and live version
  categories          The category ids "listing.categories" can use (up to 3)
  open                Open the theme (or all themes) in the developer portal
  preview             A fresh preview link (2 hours) for the development copy
                      on your Test Flight store; --no-browser to only print it
  submit [version]    Submit a draft for review (default: the newest version)
  pull [version]      Write a stored version (default: the newest) into the
                      folder; --yes overwrites local files that differ
  package [file]      Zip the theme source (default: <theme_id>.zip) to upload
                      in the portal

Options
  --theme <id>        The theme (default: "theme_id" in vondera.theme.json)
  --store <id>        With dev, preview and init: the Test Flight store
  --create            With push: create the theme first (--theme for its id)
  --name <text>       With init and push --create: the theme's name
  --notes <text>      With push and submit: what changed
  -y, --yes           With pull: overwrite local files

Examples
  vondera theme init my-theme --store abc123
  vondera theme push --create --theme aurora --name "Aurora"
  vondera theme dev
  vondera theme check
  vondera theme submit --notes "Fixed mobile header"
  vondera theme pull 3 --yes

--json
  check       { "ok", "errors": [Finding], "warnings": [Finding], "hints": [Finding], "stats": { files, bytes } }
              Finding = { "file": path|null, "line": number|null, "message", … }
              Printed whether or not the check passed; exit 5 when it failed (the
              document then also has an "error" object). \`push\` prints the same
              under "check" when the server refuses the upload.
  list        { "themes": [...] }
  categories  { "categories": [{ "id", "name" }] }
  push, submit, … { "ok": true, "result": … }. dev is not available with --json.`,

  apps: `Usage: vondera apps

Lists your apps with their ids, status, version and category.
Create one with \`vondera app create\`; inspect one with \`vondera app info\`.

--json: { "apps": [{ "id", "name", "status", "version", "category" }] }`,

  stores: `Usage: vondera stores

Lists your Test Flight stores. Add stores in the developer portal (Testing stores).

--json: { "stores": [{ "id", "name", "country", "email" }] }`,

  stats: `Usage: vondera stats [--app <id>] [--from YYYY-MM-DD] [--to YYYY-MM-DD]

Installs, uninstalls, churn, revenue, listing views and conversion for one app
(--app, or the linked folder) or for all your apps.

Example
  vondera stats --from 2026-11-01 --to 2026-11-30

--json: { "app_id": string|null, "totalInstalls", "activeInstalls", "lifetimeInstalls",
          "totalUninstalls", "churnRate", "totalRevenue", "totalViews", "conversionRate" }`,

  reviews: `Usage: vondera reviews [--app <id>] [--page <n>]

Merchant reviews for an app, 10 per page.

--json: { "app_id", "items": [{ "rating", "storeName", "comment", "createdAt", "edited" }],
          "currentPage", "totalPages", "totalItems" }`,
};

/** Help for one command, or the overview when the command is unknown or missing. */
export function helpFor(command) {
  return COMMAND_HELP[command] || HELP;
}
