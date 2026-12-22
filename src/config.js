import os from 'node:os';
import path from 'node:path';

// "CLI key (Vondera CLI)" in project brands-61c3d: not secret (it only names
// the project), limited to Identity Toolkit + Token Service, and without the
// referrer restriction the portals' browser keys have (a CLI sends none).
const PRODUCTION = {
  portalUrl: 'https://developers.vondera.app',
  apiUrl: 'https://production.api.vondera.app/api/developers',
  firebaseApiKey: 'AIzaSyD3iW2GlDF9x7WL7oQFttmxHlfN1M8JI10',
};

/** Env overrides point the CLI at staging or a local backend. */
export function loadConfig(env = process.env) {
  return {
    portalUrl: (env.VONDERA_PORTAL_URL || PRODUCTION.portalUrl).replace(/\/+$/, ''),
    apiUrl: (env.VONDERA_API_URL || PRODUCTION.apiUrl).replace(/\/+$/, ''),
    firebaseApiKey: env.VONDERA_FIREBASE_API_KEY || PRODUCTION.firebaseApiKey,
    // A saved session passed through the environment (CI, agents); wins over credentials.json.
    credentials: env.VONDERA_CREDENTIALS,
    // The developer account to work on, when you are on someone's team; wins over `vondera account use`.
    account: env.VONDERA_ACCOUNT?.trim() || undefined,
    configDir:
      env.VONDERA_CONFIG_DIR ||
      path.join(env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'vondera'),
  };
}
