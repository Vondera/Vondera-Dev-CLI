# {{NAME}}

A Vondera app created with `vondera init`.

## Run it

```bash
npm install
cp .env.example .env    # add your client id and secret from the developer portal
npm run dev             # http://localhost:3000, restarts on save
```

In another terminal, connect a Test Flight store to your machine:

```bash
vondera dev
```

## Routes

| Route | Called by Vondera when |
|---|---|
| `POST /install` | the app is installed or reauthorized, or a merchant updates its setup form |
| `POST /uninstall` | the app is uninstalled |
| `POST /webhooks/vondera` | a subscribed event happens (signed with your client secret) |
| `GET /health` | (for your hosting) |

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
