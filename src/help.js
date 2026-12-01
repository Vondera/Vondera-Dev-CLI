export const HELP = `Vondera CLI: build, test and ship Vondera apps.

Usage: vondera <command> [options]
       vondera <command> --help     Details, options and examples for one command

Account
  login                     Sign in through the developer portal (browser)
  logout                    Remove the saved session from this computer
  whoami                    Show the signed-in developer

Build
  init <folder>             Create a plugin server from the starter template
  dev                       Tunnel a Test Flight store's traffic to your local plugin
  trigger <event|endpoint>  Send a signed test delivery (orders.created, install, ...)

App settings (vondera.app.json)
  app pull                  Save the app's settings to vondera.app.json
  app diff                  Show local changes not on Vondera yet
  app push                  Upload changed settings

Storefront extensions
  ext list                  Extensions on Vondera and their review status
  ext pull                  Save every extension's source to extensions/
  ext validate [name]       Validate and render a preview to .vondera/
  ext push [name]           Create or update drafts from vondera.app.json
  ext dev <name>            Re-validate and update the draft on every save
  ext submit <name>         Submit an extension for review
  ext retire <name>         Stop an extension rendering everywhere

Release
  release status            Publish checklist and review requests
  release submit            Submit the first release, or an update, for review
  release cancel <id>       Cancel a pending review request

Insights
  apps                      Your apps and their ids
  stores                    Your Test Flight stores
  stats                     Installs, revenue and churn
  reviews                   Merchant reviews

Global options
  --app <id>                App to act on (default: app_id in vondera.app.json)
  -y, --yes                 Skip confirmation prompts
  -v, --version             Print the CLI version
  -h, --help                Show help

Environment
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

Shows the developer account and API the CLI is signed in to.`,

  init: `Usage: vondera init <folder> [--app <id>] [--store <id>]

Creates a plugin server (Express + vondera-app-developer) with install,
uninstall and signed-webhook routes, plus a vondera.app.json linking it.

Options
  --app <id>          Link the folder to this app
  --store <id>        Default Test Flight store for dev and trigger

Example
  vondera init my-plugin --app abc123
  cd my-plugin && npm install && npm run dev`,

  dev: `Usage: vondera dev [--app <id>] [--store <id>] [--port <n>] [--tunnel-url <url>]
       vondera dev --clear

Starts a Cloudflare tunnel to your local plugin and routes one Test Flight
store's installs, webhooks and fulfillment to it. Requests are logged as they
arrive. Ctrl-C points the store back at your app's own endpoints.

Options
${APP_OPTION}
  --store <id>        Test Flight store (default: store_id, or your only store)
  --port <n>          Port your plugin listens on (default: dev_port, else 3000)
  --tunnel-url <url>  Use your own public https tunnel instead of cloudflared
  --clear             Only restore the store (if dev was killed before cleanup)

Requires cloudflared (macOS: brew install cloudflared) unless --tunnel-url is set.

Examples
  vondera dev
  vondera dev --port 8080 --store abc123
  vondera dev --clear`,

  trigger: `Usage: vondera trigger <event|endpoint> [--store <id>]
       vondera trigger --list

Sends a signed test delivery from Vondera. Events: orders.created,
products.updated, ... Lifecycle endpoints: install, uninstall, form_update,
fulfill. With a store (--store, or store_id in vondera.app.json) it goes to
that store's dev tunnel while \`vondera dev\` runs; otherwise to the app's saved URL.

Options
${APP_OPTION}
  --store <id>        Send to this Test Flight store's dev tunnel
  --list              List every event and endpoint

Examples
  vondera trigger orders.created
  vondera trigger install --store abc123`,

  app: `Usage: vondera app <pull|diff|push> [--app <id>] [-y]

Keeps your app's settings (general, listing, endpoints, scopes, webhooks,
setup form, pricing) in vondera.app.json.

  pull                Save the settings from Vondera into vondera.app.json
  diff                List the fields you changed locally
  push                Show the changes, confirm, upload only changed sections

Listing images may be https URLs or local files; local files are uploaded.
On a published app, pushed changes stay pending until \`vondera release submit\`.

Options
${APP_OPTION}
  -y, --yes           Push without asking (for CI)

Examples
  vondera app pull --app abc123
  vondera app diff
  vondera app push -y`,

  ext: `Usage: vondera ext <command> [name] [options]

Storefront extensions declared under "extensions" in vondera.app.json.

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

Examples
  vondera ext pull
  vondera ext dev "Size chart"
  vondera ext submit "Size chart"`,

  release: `Usage: vondera release <status|submit|cancel <request-id>> [options]

  status              Publish checklist, pending changes and review requests
  submit              Submit the first release, or an update of a live app
  cancel <id>         Withdraw a pending review request

Options
${APP_OPTION}
  --notes <text>      With submit: notes for the reviewer (updates only)
  -y, --yes           With submit: do not ask

Examples
  vondera release status
  vondera release submit --notes "Adds products:write for stock sync"`,

  apps: `Usage: vondera apps

Lists your apps with their ids, status, version and category.`,

  stores: `Usage: vondera stores

Lists your Test Flight stores. Add stores in the developer portal (Testing stores).`,

  stats: `Usage: vondera stats [--app <id>] [--from YYYY-MM-DD] [--to YYYY-MM-DD]

Installs, uninstalls, churn, revenue, listing views and conversion for one app
(--app, or the linked folder) or for all your apps.

Example
  vondera stats --from 2026-11-01 --to 2026-11-30`,

  reviews: `Usage: vondera reviews [--app <id>] [--page <n>]

Merchant reviews for an app, 10 per page.`,
};

/** Help for one command, or the overview when the command is unknown or missing. */
export function helpFor(command) {
  return COMMAND_HELP[command] || HELP;
}
