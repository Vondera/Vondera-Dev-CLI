import { execFileSync, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { CliError } from './auth.js';
import { hasCommand } from './doctor.js';
import { terminalPrompt } from './project.js';
import { PROBE_HEADER } from './proxy.js';

const TRYCLOUDFLARE = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/;

export function parseTunnelUrl(text) {
  return TRYCLOUDFLARE.exec(text)?.[0] || null;
}

// Cloudflare's own release files, pinned: checksums from the release page. Update the version and all of them together.
const CLOUDFLARED = {
  version: '2026.12.2',
  files: {
    'darwin-arm64': ['cloudflared-darwin-arm64.tgz', '9a01239dc2fbdb1af4b7ea7230db612069ae2e6a2ca4466ee70e18b04b7156e3', 20],
    'darwin-x64': ['cloudflared-darwin-amd64.tgz', 'f64432dc7b116f78f70853900cc2bb2fd8bc2d9b38acd704b23dcdce2cacfa97', 22],
    'linux-arm64': ['cloudflared-linux-arm64', '4dcab96c353485a9b7f3919c2762f2875560553469460c821a696b6f16e2d947', 38],
    'linux-x64': ['cloudflared-linux-amd64', '758796d8fdea3c095a6899865e50a7a80b99d12d63a6e0e881ac14dcb1da51c2', 41],
    'win32-x64': ['cloudflared-windows-amd64.exe', '6957105acaf646bd45a85f651057bde93738a7124dc41d6324f8abfe530a7264', 56],
  },
};

/**
 * The cloudflared to run: yours when it is installed, else the CLI's own copy, which it offers to download once.
 * Without a terminal to ask in, answers 'cloudflared' and startCloudflared explains how to install it.
 */
export async function ensureCloudflared({ configDir }, {
  log = console.log, prompt = terminalPrompt, fetchImpl = fetch, commandExists = hasCommand,
  platform = `${process.platform}-${process.arch}`, files = CLOUDFLARED.files, extract = extractTgz,
} = {}) {
  if (commandExists('cloudflared')) return 'cloudflared';
  const dir = path.join(configDir, 'bin');
  const target = path.join(dir, `cloudflared-${CLOUDFLARED.version}${platform.startsWith('win32') ? '.exe' : ''}`);
  if (fs.existsSync(target)) return target;
  if (!files[platform] || !prompt.interactive()) return 'cloudflared';

  const [name, sha256, megabytes] = files[platform];
  const answer = await prompt.ask(`vondera dev needs cloudflared, Cloudflare's free tunnel program. Download it now (${megabytes} MB, from Cloudflare's GitHub)? [Y/n]`, 'y');
  if (!/^y(es)?$/i.test(answer)) return 'cloudflared';

  log(`Downloading cloudflared ${CLOUDFLARED.version}…`);
  const response = await fetchImpl(`https://github.com/cloudflare/cloudflared/releases/download/${CLOUDFLARED.version}/${name}`)
    .catch((error) => { throw new CliError(`Could not download cloudflared: ${error.message}`); });
  if (!response.ok) throw new CliError(`Could not download cloudflared: GitHub answered ${response.status}`);
  const data = Buffer.from(await response.arrayBuffer());
  if (crypto.createHash('sha256').update(data).digest('hex') !== sha256) {
    throw new CliError('The cloudflared download does not match its checksum, so it was not used. Try again, or install cloudflared yourself.');
  }
  fs.mkdirSync(dir, { recursive: true });
  // Written under another name first: a half-written program is never found by the next run.
  const partial = `${target}.${process.pid}`;
  fs.writeFileSync(partial, name.endsWith('.tgz') ? extract(data) : data, { mode: 0o755 });
  fs.renameSync(partial, target);
  return target;
}

/** The archive holds one file, `cloudflared`. */
const extractTgz = (data) => execFileSync('tar', ['-xzOf', '-', 'cloudflared'], { input: data, maxBuffer: 200 * 1024 * 1024 });

/**
 * Cloudflare quick tunnel (no account needed) to a local port.
 * @returns {Promise<{url: string, stop: () => void}>}
 */
export function startCloudflared(localPort, { command = 'cloudflared', spawnImpl = spawn, timeoutMs = 30_000 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawnImpl(
      command,
      ['tunnel', '--no-autoupdate', '--url', `http://127.0.0.1:${localPort}`],
      { stdio: ['ignore', 'pipe', 'pipe'] },
    );
    const stop = () => child.kill('SIGTERM');
    let output = '';
    const timer = setTimeout(() => {
      stop();
      reject(new CliError('cloudflared did not start a tunnel within 30s. Try again, or pass --tunnel-url.'));
    }, timeoutMs);

    const onData = (chunk) => {
      output += chunk.toString();
      const url = parseTunnelUrl(output);
      if (url) {
        clearTimeout(timer);
        resolve({ url, stop });
      }
    };
    child.stdout?.on('data', onData);
    child.stderr?.on('data', onData);
    child.on('error', (error) => {
      clearTimeout(timer);
      reject(error.code === 'ENOENT'
        ? new CliError('cloudflared is not installed. Install it (macOS: `brew install cloudflared`) or pass --tunnel-url.')
        : error);
    });
    child.on('exit', (code) => {
      clearTimeout(timer);
      reject(new CliError(`cloudflared exited (${code}) before the tunnel was ready.`));
    });
  });
}

/** Quick-tunnel DNS takes a few seconds; the backend refuses a URL it cannot resolve. */
export async function waitForTunnel(url, { fetchImpl = fetch, timeoutMs = 60_000, intervalMs = 1500 } = {}) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetchImpl(`${url}/__vondera_probe`, { headers: { [PROBE_HEADER]: '1' } });
      if (res.status === 204) return;
    } catch {
      // Not resolvable yet.
    }
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
  throw new CliError(`The tunnel ${url} never became reachable. Try again.`);
}
