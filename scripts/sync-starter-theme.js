// Copies Vondera's starter theme (Themes/vondera-starter in the monorepo) into
// templates/theme-starter, which is committed: the CLI installs from GitHub, outside the monorepo.
// Run `npm run sync-starter` after changing the starter theme, then commit templates/theme-starter.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const from = fileURLToPath(new URL('../../../Themes/vondera-starter/', import.meta.url));
const to = fileURLToPath(new URL('../templates/theme-starter/', import.meta.url));
if (!fs.existsSync(`${from}layout/theme.liquid`)) {
  console.error(`Starter theme not found at ${from}`);
  process.exit(1);
}
fs.rmSync(to, { recursive: true, force: true });
fs.cpSync(from, to, { recursive: true, filter: (src) => !/\/\.[^/]*$/.test(src) });
console.log(`Synced the starter theme into ${to}`);
