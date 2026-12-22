# Instructions for AI assistants working on this app

This folder is the server for **{{NAME}}**, a Vondera app (plugin) created with `vondera init`. It is an Express
server on the `vondera-app-developer` SDK. Read this whole file before you change anything.

## Ground rules

1. **Never run `vondera app push`, `vondera release *` (`publish`, `update`, `submit`, `cancel`), `vondera ext
   submit` or `vondera ext retire` unless the developer asks.** They change the live app, send it to review or stop
   an extension rendering on every store.
2. **Safe to run:** `npm run dev`, `vondera dev`, `vondera trigger`, `vondera app diff`, `vondera ext validate`.
   `vondera dev` only routes the developer's own Test Flight store to this machine until you stop it.
3. **Never commit `.env`** (it holds the client secret). Never print, log or hard-code the client secret or any store
   token. `.gitignore` already excludes `.env`, `data/` and `.vondera/`; keep it that way. Commit `vondera.app.json`.
4. **Some things only the developer can do in the developer portal:** reveal or rotate credentials, request
   payouts, delete or transfer the app. The API refuses them from the CLI. Say so instead of looking for a way round.

## What Vondera calls

| Route | When | Handler in `src/server.js` |
|---|---|---|
| `POST /install` | The app is installed, reauthorized or updated, or the merchant saves the setup form again | stores the store's tokens |
| `POST /uninstall` | The app is uninstalled from a store | removes the store |
| `POST /webhooks/vondera` | An event you subscribed to happens (`orders.created`, `products.updated`, ...) | `switch (trigger)` |

- **Install** body: `action` (`install`, `update` ...), `store_id`, `access_token`, `refresh_token`, `expires_at`,
  `scopes`, `setup_data`, and `test` on a test call. Save all tokens exactly as received on every install or update:
  a new `access_token` and `refresh_token` replace the old ones.
- **Webhook** body: `{ trigger, storeId, body, test }`. `body` is the event's data; for details such as a whole order
  call the API with that store's token. Answer 2xx quickly and do slow work after responding.
- Answer `test: true` calls with success and no side effects. Add a webhook to `vondera.app.json`
  (`settings.webhooks`: `event`, `url`, `reason`) and handle it in the `switch`.
- The route paths must match `settings.endpoints` and `settings.webhooks` in `vondera.app.json`. `vondera dev`
  keeps the saved paths and swaps in a tunnel, so don't rename routes without updating that file.

## Webhook signatures

Every delivery (events and lifecycle calls) carries `X-Vondera-Timestamp` and `X-Vondera-Signature`
(`sha256=<hex>`; `X-Vondera-Signature-256` is the bare hex). The signature is HMAC-SHA256, keyed with the app's client secret, over `${timestamp}.${rawBody}`.

- Verify against the **raw bytes**, never re-serialized JSON. The template does it with `express.raw({ type:
  'application/json' })` then `vonderaWebhookAuth(VONDERA_CLIENT_SECRET)`, which answers 401 on a bad signature and
  sets `req.body` to the parsed JSON. Do not put `express.json()` before that route.
- Outside Express use `verifyWebhookSignature({ secret, rawBody, timestamp, signature })`.
- `/install` and `/uninstall` are signed the same way (same headers, same scheme) and carry store tokens. Verify the
  signature first, with the same `express.raw` + `vonderaWebhookAuth` pair the template uses on all three routes.
  Keep the second layer too: `/install` only stores a token after it works against the Vondera API.
- `vondera trigger` sends signed deliveries as well, so a failing signature locally means the wrong
  `VONDERA_CLIENT_SECRET` in `.env` or a body parsed before the check, not a missing signature.

## Store tokens and the API client

- Every store that installs the app gets its own access token and refresh token. One `VonderaClient` holds the app
  credentials (`clientId`, `clientSecret`, `appId`); `storeClient(storeId)` in `src/server.js` binds one store with
  `forStore(accessToken, { refreshToken, onTokens })`.
- Never call `setAccessToken()` on a shared client: concurrent requests for other stores would use the wrong token.
- An expired token refreshes itself once; `onTokens` receives the new tokens and **must persist them** (the template
  saves them with `installs.save`). If it doesn't, the next request uses a dead token.
- The SDK is **server-only**. Never import it in browser code. Never send the client secret, an `access_token` or a
  `refresh_token` to a browser, a page, an iframe URL or a log line.
- Calls need scopes. A missing scope fails with HTTP 403 and `error.data.missingScopes`; catch `PluginApiError`.

## Scopes

Declare scopes in `vondera.app.json` under `settings.scopes`, each with a reason merchants see:
`{ "scope": "orders:read", "reason": "Sync orders to your sheet" }`. Ask for the least the app needs (prefer `:read`
over `:write`, add a scope only when a call fails for lack of it). Merchants must approve added scopes, after which Vondera sends an
`update` call to `/install` with the new tokens and scopes. Check the SDK README for which scope each method needs. Run
`vondera app diff` to see what changed locally; do not push it yourself.

## Pagination and rate limits

- Use `paginate` for every list: `for await (const order of paginate((pageNo) => store.orders.list({ pageNo, limit:
  50 }))) { ... }`. Don't write page loops by hand.
- The limit is **150 requests per minute for each app and store pair**. Over it the API answers 429 with
  `Retry-After`. The template sets `retry: {}` on the client, which waits and retries on 429. Keep it, and batch
  calls (the SDK has bulk methods for inventory and pricing) instead of looping.

## Payments

Vondera takes the payment and tells the app; never handle cards. Use `store.billing.getEntitlement()` for access. Payment events go to `settings.payment_webhook.url` (`vonderaWebhookAuth`, ignore repeats by `event.id`, answer 2xx;
test with `vondera trigger charge.paid`). In-app charges (`billing:charge`): `createCharge`, `pay(charge.id)`, deliver on `charge.paid`.
Usage pricing (plan `usage`, scope `billing:usage`): `billing.reportUsage({ units, idempotency_key })` after the work; billed at renewal, never past the cap (409 `cap_reached`, `no_paid_period`).

## Embedded merchant UI

Only if the app has a UI: set `settings.general.has_ui` to `true` in `vondera.app.json`, serve the UI from the same
host as `install_endpoint`, and return `{ has_ui: true, ui_path: "/" }` from `/install`. Vondera then opens
`<install origin><ui_path>?vondera_session=<jwt>&store_id=<id>`.

- Verify the session **on the server**: `verifyUiSession(req.query.vondera_session, VONDERA_CLIENT_SECRET)` or the
  `vonderaUiSession(secret)` middleware (claims on `req.vonderaSession`: `storeId`, `appId`, `installationId`).
  The token lasts about 15 minutes and is signed with the client secret.
- Then use the stored tokens for that `storeId`. The browser never receives a token or the secret. `app_url` is a
  public marketing page and is never embedded.

## UI guidelines (required for app review)

Pick the surface first. **Embedded app UI** (the `has_ui` page, shown in the dashboard and the mobile app WebView)
follows Vondera's style. **Storefront extensions** follow the merchant's theme, never Vondera's. The **setup form**
is rendered by Vondera: write clear labels and help text only.

- **UI kit:** in `<head>` add `<link rel="stylesheet" href="https://developers.vondera.app/design/v2/vondera-app-ui.css">`
  and `<script src="https://developers.vondera.app/design/v2/vondera-app-ui.js"></script>`, then `class="vd-app"` on
  `<body>`. The script follows the dashboard's theme, language and direction by itself; add `data-locales="en"` to it
  when the page is English only. Use the `vd-*` classes on native elements (`vd-page`, `vd-card`, `vd-btn`, `vd-field`,
  `vd-table`, `vd-badge`, `vd-banner`, `vd-tabs`, `vd-dialog`, ...) and the `--vd-*` colors in your own CSS, never fixed
  colors. Every part with its markup: https://developers.vondera.app/docs/reference/ui-kit.md. Never use this CSS in
  storefront extensions.
- **Dashboard actions:** `Vondera.toast(message, "success")`, `await Vondera.confirm({ title, message, confirmLabel, destructive })`,
  `await Vondera.navigate("order", id)`, `Vondera.autoResize()`, `await Vondera.pay(chargeId)`. With a bundler, import them
  from `vondera-app-developer/browser` (1.19.0 or later) and call `followDashboard()` once. `navigate` answers `false` in
  the mobile app: keep a fallback. Never use `alert()` or `window.confirm()`.
- **Color:** violet `#5900FF` only for the one primary action per view; no own brand color on primary buttons, no
  full-page gradients. Status colors keep their meaning (green success, yellow pending, pink error or destructive,
  blue info). Never rely on color alone: add a label or icon.
- **Type:** Inter (Latin), Noto Kufi Arabic (Arabic), JetBrains Mono for codes and IDs. No serif or display fonts.
  Sentence case everywhere. Body 14px or larger, never below 12px. Money and counts in tabular numbers (`vd-num`),
  written like `EGP 1,250`.
- **Layout:** no own sidebar, top bar or logo header: the dashboard provides navigation. White cards with 1px
  borders on the paper background; shadows only for menus and modals. Works from 360px with no horizontal page
  scroll (wide tables scroll inside `vd-table-wrap`). Tap targets at least 40px. The primary action goes last.
- **States:** every screen that loads data has a loading state, an empty state that says what to do next, and an
  error state with a retry. Confirm destructive actions in a modal that names what will be deleted. No pop-ups or
  new windows for core tasks, no autoplay.
- **Copy:** short sentences, verb buttons ("Connect store"), errors that say what happened and how to fix it.
- **Arabic:** set `dir="rtl"` and `lang="ar"` when the merchant's language is Arabic, use logical CSS
  (`margin-inline-start`, `text-align: start`), wrap numbers, URLs and codes in `<bdi>`, mirror arrows but not logos,
  line height 1.6-1.7, no letter-spacing.
- **Accessibility (WCAG 2.1 AA):** contrast 4.5:1 (3:1 for large text and UI borders), everything reachable by
  keyboard with a visible focus ring, visible labels (a placeholder is not a label), `aria-label` on icon-only
  buttons, alt text on images, respect `prefers-reduced-motion`.
- **Branding:** never use the Vondera logo or imply the app is made by Vondera, in the UI or the listing name.
- **Storefront extensions:** inherit the theme (`font: inherit`, `color: inherit` or `currentColor`) and expose
  colors as section settings with defaults. Prefix every CSS class with the app's own prefix
  (`.acme-reviews__title`). Responsive from 320px, RTL-safe, images lazy-loaded and sized. No JavaScript, no
  web-font imports, no `!important`, no Vondera branding, nothing fixed or overlaid that covers the buy button.
  `vondera ext validate` checks pages and slots.
- **Listing:** icon 512x512 PNG, square and unrounded, readable at 48px, no text. 3-6 screenshots at 1600x1000 of
  the real UI, no device frames. The first description line says what the app does; list real features and all fees.

## Test loop

1. `npm install`, copy `.env.example` to `.env`, add the client secret from the portal (app, Credentials).
2. `npm run dev` (Node 22+, restarts on save), and in a second terminal `vondera dev` to connect the Test Flight
   store to localhost. Requests print in that terminal.
3. `vondera trigger --list` shows every test delivery; `vondera trigger orders.created` (or `install`, `uninstall`,
   `form_update`) sends a signed one to your server. Fix, repeat. `vondera app diff` before the developer pushes.

## Before going live

`src/installs.js` keeps every store's tokens in `data/installs.json`. That is for development and one instance
only. **Replace it with a real database** (encrypt tokens at rest) and keep the same `get`, `save` and `remove`
methods. Host the server on a public https URL, then point `settings.endpoints` and `settings.webhooks` at it.
