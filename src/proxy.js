import http from 'node:http';

export const PROBE_HEADER = 'x-vondera-cli-probe';
const SNIFF_BYTES = 64 * 1024;

const time = () => new Date().toTimeString().slice(0, 8);

/** What a request is: the webhook event header, or a lifecycle payload's action. */
function describe(req, bodyStart) {
  const event = req.headers['x-vondera-event'];
  if (event) return event;
  const action = /"action"\s*:\s*"([\w.-]+)"/.exec(bodyStart)?.[1];
  return action || '';
}

/**
 * Sits between the tunnel and the developer's plugin on localhost and logs one
 * line per request. Bodies and headers pass through byte-for-byte, so webhook
 * signatures still verify.
 */
export async function startLoggingProxy({ targetPort, log = console.log }) {
  const server = http.createServer((req, res) => {
    if (req.headers[PROBE_HEADER]) {
      res.writeHead(204).end();
      return;
    }
    const started = Date.now();
    let bodyStart = '';
    req.on('data', (chunk) => {
      if (bodyStart.length < SNIFF_BYTES) bodyStart += chunk.toString('utf8', 0, SNIFF_BYTES);
    });

    const line = (status, note = '') => {
      const what = describe(req, bodyStart);
      // The dashboard session in a page's address signs its holder in: never print it.
      const url = req.url.replace(/(vondera_session=)[^&]+/, '$1…');
      log(`${time()}  ${req.method} ${url}${what ? `  ${what}` : ''}  ${status}  ${Date.now() - started}ms${note}`);
    };

    const upstream = http.request(
      {
        host: 'localhost', // IPv4 or IPv6, whichever the plugin listens on
        port: targetPort,
        method: req.method,
        path: req.url,
        headers: { ...req.headers, host: `localhost:${targetPort}` },
      },
      (upstreamRes) => {
        res.writeHead(upstreamRes.statusCode, upstreamRes.headers);
        upstreamRes.pipe(res);
        upstreamRes.on('end', () => line(upstreamRes.statusCode));
      },
    );
    upstream.on('error', () => {
      if (!res.headersSent) res.writeHead(502, { 'Content-Type': 'text/plain' });
      res.end(`Nothing is listening on localhost:${targetPort}`);
      line(502, `  (is your plugin running on port ${targetPort}?)`);
    });
    req.pipe(upstream);
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return {
    port: server.address().port,
    close: () => {
      server.close();
      server.closeAllConnections?.();
    },
  };
}
