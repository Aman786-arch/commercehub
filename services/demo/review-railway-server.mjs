import './block-database.mjs';
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';
import { reviewRailwayConfig, reviewRequestKind } from './review-railway-policy.mjs';

export function createReviewServer(handle, config) {
  const server = createServer(async (req, res) => {
    const kind = reviewRequestKind(req.url ?? '', req.method ?? '');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    if (kind === 'health') {
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end('{"status":"ok"}');
      return;
    }
    if (kind === 'deny' || req.headers.host !== config.host) {
      res.writeHead(404, { 'Cache-Control': 'no-store' }); res.end(); return;
    }
    if (Number(req.headers['content-length'] ?? 0) > 8192 && req.url.startsWith('/api/demo/')) {
      res.writeHead(413, { 'Cache-Control': 'no-store' }); res.end(); return;
    }
    // Match the old Nginx boundary: browser-supplied framework dispatch headers are not trusted.
    for (const name of Object.keys(req.headers)) {
      if (/^x-(?:middleware-|invoke-|nextjs-)|^x-matched-path$|^x-now-route-matches$|^x-forwarded-/i.test(name)) delete req.headers[name];
    }
    req.headers['x-forwarded-host'] = config.host;
    req.headers['x-forwarded-proto'] = 'https';
    try { await handle(req, res); }
    catch {
      if (!res.headersSent) res.writeHead(503, { 'Cache-Control': 'no-store' });
      res.end(); // No request, configuration, or framework exception details in responses/logs.
    }
  });
  server.headersTimeout = 15000;
  server.requestTimeout = 25000;
  server.keepAliveTimeout = 5000;
  server.maxHeadersCount = 64;
  return server;
}

async function main() {
  let app;
  try {
    const config = reviewRailwayConfig(process.env);
    const { default: next } = await import('next');
    app = next({ dev: false, hostname: config.hostname, port: config.port, quiet: true });
    await app.prepare();
    const server = createReviewServer(app.getRequestHandler(), config);
    server.on('error', () => { process.stderr.write('REVIEW_LISTENER_FAILED\n'); process.exit(1); });
    server.listen(config.port, config.hostname);
    for (const signal of ['SIGINT','SIGTERM']) process.once(signal, () => {
      const deadline = setTimeout(() => process.exit(1), 10000); deadline.unref();
      server.close(() => { void app.close().finally(() => process.exit(0)); });
      server.closeIdleConnections();
    });
  } catch {
    process.stderr.write('REVIEW_STARTUP_REJECTED\n');
    if (app) await app.close().catch(() => {});
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
