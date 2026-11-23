import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { request } from 'node:http';
import net from 'node:net';
import { readFile, stat } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { allowedDemoRoute } from '../../src/lib/demo/contracts.ts';
import { APPROVED_BACKEND_ORIGIN, reviewRailwayConfig, reviewRequestKind } from './review-railway-policy.mjs';
import { createReviewServer } from './review-railway-server.mjs';

const env = {
  NODE_ENV: 'production', PORT: '8080', COMMERCEHUB_PAYMENTS_ENABLED: 'false', NEXT_PUBLIC_COMMERCEHUB_PAYMENTS_ENABLED: 'false',
  DEMO_BACKEND_ORIGIN: APPROVED_BACKEND_ORIGIN, DEMO_STOREFRONT_ORIGIN: 'https://offline-review.up.railway.app',
  RAILWAY_PUBLIC_DOMAIN: 'offline-review.up.railway.app', DEMO_SERVICE_SHARED_SECRET: 'offline-fixture-'.repeat(5),
  NODE_OPTIONS: '--import=./services/demo/block-database.mjs',
};

test('review configuration accepts only an isolated Railway origin and the audited backend', () => {
  assert.deepEqual(reviewRailwayConfig(env), { port: 8080, hostname: '0.0.0.0', host: 'offline-review.up.railway.app' });
  for (const patch of [
    { DEMO_BACKEND_ORIGIN: 'https://unapproved.invalid' }, { DEMO_STOREFRONT_ORIGIN: APPROVED_BACKEND_ORIGIN },
    { DEMO_STOREFRONT_ORIGIN: 'https://commercehub-aman.vercel.app' }, { DEMO_STOREFRONT_ORIGIN: env.DEMO_STOREFRONT_ORIGIN + '/' },
    { DEMO_STOREFRONT_ORIGIN: 'http://offline-review.up.railway.app' }, { RAILWAY_PUBLIC_DOMAIN: '' },
    { RAILWAY_PUBLIC_DOMAIN: 'different-review.up.railway.app' }, { DEMO_SERVICE_SHARED_SECRET: '' },
    { NODE_OPTIONS: '--inspect=0.0.0.0' }, { NODE_TLS_REJECT_UNAUTHORIZED: '0' }, { NODE_ENV: 'development' }, { PORT: '3000' },
  ]) assert.throws(() => reviewRailwayConfig({ ...env, ...patch }), /^Error: REVIEW_CONFIGURATION_REJECTED$/);
});

test('both payment flags must remain false and backend/production credentials are forbidden', () => {
  for (const key of ['COMMERCEHUB_PAYMENTS_ENABLED','NEXT_PUBLIC_COMMERCEHUB_PAYMENTS_ENABLED']) {
    for (const value of ['true','FALSE','',undefined]) assert.throws(() => reviewRailwayConfig({ ...env, [key]: value }));
  }
  for (const key of ['DATABASE_URL','DIRECT_URL','PRISMA_DATABASE_URL','PGHOST','RAZORPAY_KEY_ID','NEXT_PUBLIC_RAZORPAY_KEY_ID','DEMO_DATABASE_URL','DEMO_SCHEMA_DATABASE_URL','DEMO_RAZORPAY_KEY_SECRET','DEMO_SESSION_SECRET','DEMO_SERVICE_RUNTIME','DEMO_SERVICE_ORIGIN','COMMERCEHUB_PRODUCTION_DATABASE_HOST','COMMERCEHUB_TEST_DATABASE_URL','COMMERCEHUB_SCHEMA_DATABASE_URL','VERCEL','NEXT_PUBLIC_DEMO_SERVICE_SHARED_SECRET']) {
    assert.throws(() => reviewRailwayConfig({ ...env, [key]: 'forbidden-fixture' }));
  }
});

test('review API methods exactly reuse the existing application route contract', () => {
  for (const path of ['/catalog','/session','/cart','/checkout','/orders','/orders/00000000-0000-0000-0000-000000000000','/payments/initiate','/payments/verify','/payments/recover','/unknown']) {
    for (const method of ['GET','HEAD','POST','DELETE','PUT','OPTIONS']) {
      assert.equal(reviewRequestKind('/api/demo' + path, method) === 'next', allowedDemoRoute(path, method));
    }
  }
});

test('review ingress denies production routes, route traversal and image-optimizer bypasses', () => {
  for (const target of ['/','/api/auth/session','/api/payments/webhook','/api/demo/catalog?extra=1','/demo/../api/orders','/_next/static/../../api/orders','/images/%2e%2e/api/orders','/images/%252e%252e/api/orders','//demo','/images/a%5cb','/_next/image?url=%2Fapi%2Forders&w=100&q=75','/_next/image?url=https%3A%2F%2Foutside.invalid%2Fa&w=100&q=75','/_next/image?url=%2Fimages%2Fa.jpg&url=%2Fapi%2Forders']) {
    assert.equal(reviewRequestKind(target, 'GET'), 'deny');
  }
  for (const target of ['/demo','/demo?_rsc=fixture','/_next/static/chunks/demo.js','/_next/static/chunks/%5Bapp%5D.js','/images/lamp.jpg','/_next/image?url=%2Fimages%2Flamp.jpg&w=640&q=75']) assert.equal(reviewRequestKind(target, 'GET'), 'next');
  assert.equal(reviewRequestKind('/demo', 'POST'), 'deny');
  assert.equal(reviewRequestKind('/healthz', 'GET'), 'health');
});

test('real loopback HTTP boundary enforces host, body size, header filtering and safe readiness', async () => {
  let handled = 0;
  const server = createReviewServer((req, res) => {
    handled++;
    assert.equal(req.headers['x-invoke-path'], undefined);
    assert.equal(req.headers['x-forwarded-host'], env.RAILWAY_PUBLIC_DOMAIN);
    assert.equal(req.headers['x-forwarded-proto'], 'https');
    res.writeHead(200); res.end('offline-next-handler');
  }, reviewRailwayConfig(env));
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const call = (path, headers = {}, method = 'GET') => new Promise((resolve, reject) => {
    const req = request({ hostname: '127.0.0.1', port: server.address().port, path, method, agent: false, headers: { host: env.RAILWAY_PUBLIC_DOMAIN, ...headers } }, res => {
      let body = ''; res.on('data', b => { body += b; }); res.on('end', () => resolve({ status: res.statusCode, body, headers: res.headers }));
    }); req.on('error', reject); req.end();
  });
  try {
    const health = await call('/healthz', { host: 'railway-healthcheck.internal' });
    assert.equal(health.status, 200); assert.equal(health.body, '{"status":"ok"}'); assert.equal(health.headers['cache-control'], 'no-store');
    assert.equal((await call('/api/auth/session')).status, 404);
    assert.equal((await call('/demo', { host: 'wrong.invalid' })).status, 404);
    assert.equal((await call('/api/demo/session', { 'content-length': '9000' }, 'POST')).status, 413);
    assert.equal((await call('/demo', { 'x-invoke-path': '/api/orders', 'x-forwarded-host': 'wrong.invalid' })).status, 200);
    assert.equal(handled, 1);
  } finally { await new Promise(resolve => server.close(resolve)); }
});

test('review preloader rejects database sockets before any connection attempt', () => {
  for (const options of [{ host: '127.0.0.1', port: 5432 }, { host: 'offline.neon.tech', port: 443 }]) {
    const socket = new net.Socket();
    try { assert.throws(() => socket.connect(options), /^Error: REVIEW_FRONTEND_DATABASE_NETWORK_FORBIDDEN$/); }
    finally { socket.destroy(); }
  }
});

test('dashboard proposal and Docker context include the Railway adapter without secret build arguments', async () => {
  const settings = JSON.parse(await readFile(new URL('./review-railway.settings.json', import.meta.url), 'utf8'));
  assert.equal(settings.source.branch, 'demo-railway'); assert.equal(settings.source.rootDirectory, '/');
  assert.equal(settings.build.dockerfilePath, 'services/demo/ReviewFrontend.Dockerfile');
  assert.equal(settings.deploy.startCommand, 'node --import tsx services/demo/review-railway-server.mjs');
  assert.equal(settings.deploy.healthcheckPath, '/healthz'); assert.equal(settings.deploy.numReplicas, 1);
  const docker = await readFile(new URL('./ReviewFrontend.Dockerfile', import.meta.url), 'utf8');
  const ignore = await readFile(new URL('./ReviewFrontend.Dockerfile.dockerignore', import.meta.url), 'utf8');
  for (const file of ['review-railway-policy.mjs','review-railway-server.mjs']) { assert(docker.includes(file)); assert(ignore.includes('!services/demo/' + file)); }
  assert(!/^ARG\s/m.test(docker)); assert(ignore.includes('**/.env*')); assert(ignore.includes('.local/**'));
});

test('every local Docker COPY source is tracked and included in the review build context', async () => {
  const docker = await readFile(new URL('./ReviewFrontend.Dockerfile', import.meta.url), 'utf8');
  const rules = await readFile(new URL('./ReviewFrontend.Dockerfile.dockerignore', import.meta.url), 'utf8');
  const ignore = createRequire(import.meta.url)('ignore')().add(rules);
  const sources = docker.split(/\r?\n/).filter(line => /^COPY\s+(?!--from=)/.test(line))
    .flatMap(line => line.trim().split(/\s+/).slice(1, -1));
  assert(sources.length > 0);
  for (const source of sources) {
    const info = await stat(source);
    const listed = spawnSync('git', ['ls-files', '--', source], { encoding: 'utf8', windowsHide: true });
    assert.equal(listed.status, 0);
    const tracked = listed.stdout.trim().split(/\r?\n/).filter(Boolean);
    assert(tracked.length > 0, 'Docker COPY source must be tracked: ' + source);
    assert(tracked.some(path => !ignore.ignores(path)), 'Docker COPY source excluded from context: ' + source);
    if (info.isFile()) assert(tracked.includes(source));
  }
  const config = await readFile('next.config.ts', 'utf8');
  const css = await readFile('src/app/globals.css', 'utf8');
  assert(config.includes('loaders: ["@tailwindcss/turbopack"]'));
  assert(css.includes('@import "tailwindcss"'));
});
