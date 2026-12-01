import { spawn } from 'node:child_process';
import { CliError } from './auth.js';
import { PROBE_HEADER } from './proxy.js';

const TRYCLOUDFLARE = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/;

export function parseTunnelUrl(text) {
  return TRYCLOUDFLARE.exec(text)?.[0] || null;
}

/**
 * Cloudflare quick tunnel (no account needed) to a local port.
 * @returns {Promise<{url: string, stop: () => void}>}
 */
export function startCloudflared(localPort, { spawnImpl = spawn, timeoutMs = 30_000 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawnImpl(
      'cloudflared',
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
