import fs from 'node:fs';
import { readCredentials } from './auth.js';
import { findProjectFile } from './project.js';
import { readThemeProject } from './theme.js';

const APP = [
  ['Start developing (run the app and connect your test store)', ['dev']],
  ['Send a test event', ['trigger'], 'Which one? (install, orders.created, … Enter lists them all)'],
  ['Show local settings changes', ['app', 'diff']],
  ['Release status', ['release', 'status']],
];
const THEME = [
  ['Start developing (sync every save to your test store)', ['theme', 'dev']],
  ['Check the theme', ['theme', 'check']],
  ['Open the theme in the developer portal', ['theme', 'open']],
];
const OUTSIDE = [
  ['Create an app', ['init'], 'Folder name:', 'my-app'],
  ['Create a theme', ['theme', 'init'], 'Folder name:', 'my-theme'],
];
const ANYWHERE = [
  ['Check my setup', ['doctor']],
  ['My apps', ['apps']],
];

/**
 * `vondera` with no command, in a terminal: what makes sense in this folder. Nothing here uploads or submits by itself.
 * @returns {Promise<string[]|null>} the command to run, or null to show the full help
 */
export async function menu(config, { prompt, cwd = process.cwd() }) {
  const inApp = Boolean(findProjectFile(cwd));
  const inTheme = fs.existsSync(readThemeProject(cwd).file);
  const signedIn = Boolean(readCredentials(config));
  const items = [
    ...(signedIn ? [] : [['Sign in', ['login']]]),
    ...(inApp ? APP : []),
    ...(inTheme ? THEME : []),
    ...(inApp || inTheme ? [] : OUTSIDE),
    ...ANYWHERE,
    ['All commands', null],
  ];
  const [, command, question, fallback] = items[await prompt.choose('What do you want to do?', items.map(([label]) => label))];
  if (!command || !question) return command;
  const answer = await prompt.ask(question, fallback);
  return answer ? [...command, answer] : command;
}
