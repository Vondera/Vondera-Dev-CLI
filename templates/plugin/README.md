# {{NAME}}

A Vondera app created with `vondera init`.

## Run it

```bash
npm install
cp .env.example .env    # add your client id and secret from the developer portal
vondera dev             # starts the app and connects your Test Flight store to it
```

The app restarts when you save. To run it without a store: `npm run dev`
(http://localhost:3000).

Then open your app from the dashboard of your Test Flight store (Apps → your
app) to see your page.

## Routes

| Route | Called by Vondera when |
|---|---|
| `POST /install` | the app is installed or reauthorized, or a merchant updates its setup form |
| `POST /uninstall` | the app is uninstalled |
| `POST /webhooks/vondera` | a subscribed event happens (signed with your client secret) |
| `GET /app` | a merchant opens your app in the dashboard: `public/app/index.html` |
| `GET`, `PUT /api/page` | (your own page calls it, with the session Vondera gave it) |
| `GET /health` | (for your hosting) |

The page uses the [UI kit](https://developers.vondera.app/docs/reference/ui-kit): it
looks like the dashboard, in light and dark mode, in English and Arabic.

Set your app's endpoints in the portal (or in `vondera.app.json` and
`vondera app push`) to these paths on your production domain, for example
`https://plugin.example.com/install`. `vondera dev` keeps the paths and swaps in
your tunnel.

Store tokens are kept in `data/installs.json`. Use a real database before you
go live.

## Working with an AI assistant

`AI_INSTRUCTIONS.md` (and `AGENTS.md` / `CLAUDE.md`, which point to it) tell AI
coding assistants how this app works and what they must not run, such as
`vondera app push` or `vondera release`. They are never uploaded to Vondera.
