import express from 'express';
import { VonderaClient, vonderaUiSession, vonderaWebhookAuth } from 'vondera-app-developer';
import { installs } from './installs.js';

const { VONDERA_CLIENT_ID, VONDERA_CLIENT_SECRET, VONDERA_APP_ID, PORT = '3000' } = process.env;
if (!VONDERA_CLIENT_ID || !VONDERA_CLIENT_SECRET || !VONDERA_APP_ID) {
  console.error('Missing app credentials: copy .env.example to .env and fill it in from the developer portal.');
  process.exit(1);
}

const vondera = new VonderaClient({
  clientId: VONDERA_CLIENT_ID,
  clientSecret: VONDERA_CLIENT_SECRET,
  appId: VONDERA_APP_ID,
  retry: {},
});

/** API client for one store; refreshed tokens are saved as they rotate. */
export function storeClient(storeId) {
  const install = installs.get(storeId);
  if (!install) throw new Error(`App is not installed on store ${storeId}`);
  return vondera.forStore(install.access_token, {
    refreshToken: install.refresh_token,
    onTokens: (tokens) => installs.save(storeId, { ...installs.get(storeId), ...tokens }),
  });
}

const app = express();

app.get('/health', (_req, res) => res.json({ status: 'ok' }));

// Your page inside the merchant's dashboard: public/app/index.html, opened by Vondera at /app.
app.use('/app', express.static('public/app'));

// What that page asks your server for. The session says which store it is for: never take a store id from the browser.
const page = express.Router();
page.use(vonderaUiSession(VONDERA_CLIENT_SECRET), express.json());
page.get('/', async (req, res) => {
  const { storeId } = req.vonderaSession;
  const install = installs.get(storeId);
  if (!install) return res.status(404).json({ message: 'The app is not installed on this store' });
  // The plan the merchant pays you for. Needs no permission, so it works in a new app.
  const plan = await storeClient(storeId).billing.getEntitlement();
  return res.json({ plan: plan.status, greeting: install.greeting ?? '' });
});
page.put('/', (req, res) => {
  const { storeId } = req.vonderaSession;
  const install = installs.get(storeId);
  if (!install) return res.status(404).json({ message: 'The app is not installed on this store' });
  installs.save(storeId, { ...install, greeting: String(req.body?.greeting ?? '').slice(0, 200) });
  return res.json({ success: true });
});
app.use('/api/page', page);

// Lifecycle calls (install, update, setup form changes) are signed like webhooks.
// The signature is checked first; the token is then only trusted after it works
// against the Vondera API.
app.post('/install', express.raw({ type: 'application/json' }), vonderaWebhookAuth(VONDERA_CLIENT_SECRET), async (req, res) => {
  const { action = 'install', store_id, access_token, refresh_token, expires_at, scopes, setup_data, test } = req.body || {};
  if (test) {
    console.log(`[lifecycle] test ${action} received`);
    return res.json({ success: true });
  }
  if (!store_id || !access_token) {
    return res.status(400).json({ success: false, error: 'store_id and access_token are required' });
  }
  try {
    // Proves the token works. Needs no scope, so it holds whatever scopes this app asks for.
    await vondera.forStore(access_token).billing.getEntitlement();
    const previous = installs.get(store_id) || {};
    installs.save(store_id, {
      ...previous,
      store_id,
      access_token,
      refresh_token: refresh_token || previous.refresh_token,
      expires_at,
      scopes: scopes || previous.scopes,
      setup_data: setup_data || previous.setup_data || {},
    });
    console.log(`[lifecycle] ${action} on ${store_id}`);
    // Tells Vondera the app has a page of its own, and where.
    return res.json({ success: true, has_ui: true, ui_path: '/app' });
  } catch (error) {
    console.error(`[lifecycle] rejected ${action} for ${store_id}:`, error.message);
    return res.status(401).json({ success: false, error: 'Token was not accepted by Vondera' });
  }
});

app.post('/uninstall', express.raw({ type: 'application/json' }), vonderaWebhookAuth(VONDERA_CLIENT_SECRET), (req, res) => {
  const { store_id, test } = req.body || {};
  if (!test && store_id) installs.remove(store_id);
  console.log(`[lifecycle] ${test ? 'test ' : ''}uninstall from ${store_id}`);
  res.json({ success: true });
});

// Event webhooks are signed with your client secret; the middleware rejects
// anything else and hands you the parsed JSON.
app.post(
  '/webhooks/vondera',
  express.raw({ type: 'application/json' }),
  vonderaWebhookAuth(VONDERA_CLIENT_SECRET),
  async (req, res) => {
    const { trigger, storeId, body, test } = req.body;
    console.log(`[webhook] ${test ? 'test ' : ''}${trigger} for ${storeId}`);
    if (test) return res.json({ received: true });

    switch (trigger) {
      case 'orders.created':
        // Example: read the full order with the store's token.
        // const order = await storeClient(storeId).orders.get(body.id);
        break;
      default:
        break;
    }
    return res.json({ received: true });
  },
);

app.listen(Number(PORT), () => {
  console.log(`Plugin listening on http://localhost:${PORT}`);
  if (!process.env.VONDERA_DEV) console.log('Run `vondera dev` in another terminal to connect a Test Flight store.');
});
