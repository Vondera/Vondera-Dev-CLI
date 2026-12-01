import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CliError } from './auth.js';
import { PROJECT_FILE } from './project.js';

const TEMPLATE_DIR = fileURLToPath(new URL('../templates/plugin/', import.meta.url));
// npm strips dotfiles like .gitignore from published packages, so the template keeps them undotted.
const RENAMES = { gitignore: '.gitignore', 'env.example': '.env.example' };

function copyTemplate(from, to, vars) {
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    const source = path.join(from, entry.name);
    const target = path.join(to, RENAMES[entry.name] || entry.name);
    if (entry.isDirectory()) {
      fs.mkdirSync(target, { recursive: true });
      copyTemplate(source, target, vars);
    } else {
      const text = fs.readFileSync(source, 'utf8').replace(/\{\{(\w+)\}\}/g, (m, key) => vars[key] ?? m);
      fs.writeFileSync(target, text);
    }
  }
}

/** `vondera init <dir>`: a working plugin server, linked to an app when --app is given. */
export function init(dir, flags = {}, { log = console.log, cwd = process.cwd() } = {}) {
  if (!dir) throw new CliError('Usage: vondera init <folder> [--app <id>]');
  const target = path.resolve(cwd, dir);
  if (fs.existsSync(target) && fs.readdirSync(target).length > 0) {
    throw new CliError(`${target} already exists and is not empty.`);
  }
  fs.mkdirSync(target, { recursive: true });

  const name = path.basename(target);
  copyTemplate(TEMPLATE_DIR, target, {
    NAME: name,
    PACKAGE_NAME: name.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '') || 'vondera-app',
    APP_ID: flags.app || '',
  });
  const project = { dev_port: 3000, ...(flags.app ? { app_id: flags.app } : {}), ...(flags.store ? { store_id: flags.store } : {}) };
  fs.writeFileSync(path.join(target, PROJECT_FILE), `${JSON.stringify(project, null, 2)}\n`);

  log(`Created ${target}\n`);
  log('Next:');
  log(`  cd ${path.relative(cwd, target) || '.'}`);
  log('  npm install');
  log('  cp .env.example .env      # add your client id and secret from the portal');
  if (!flags.app) log('  vondera app pull --app <id>   # link the folder to your app (`vondera apps` lists ids)');
  log('  npm run dev               # then, in another terminal:');
  log('  vondera dev');
  return target;
}
