import { allowedDemoRoute } from '../../src/lib/demo/contracts.ts';
import { PRODUCTION_ORIGIN } from '../../src/lib/deployment-policy.ts';

// Public backend origin confirmed by the retained read-only Railway audit, 2026-11-23.
// This pin is deliberately independent of caller input and reference variables.
export const APPROVED_BACKEND_ORIGIN = 'https://commercehub-production.up.railway.app';
const reject = () => { throw new Error('REVIEW_CONFIGURATION_REJECTED'); };

export function reviewRailwayConfig(env) {
  if (env.NODE_ENV !== 'production' || env.PORT !== '8080' ||
      env.COMMERCEHUB_PAYMENTS_ENABLED !== 'false' || env.NEXT_PUBLIC_COMMERCEHUB_PAYMENTS_ENABLED !== 'false' ||
      env.NODE_TLS_REJECT_UNAUTHORIZED === '0' ||
      (env.NODE_OPTIONS && env.NODE_OPTIONS !== '--import=./services/demo/block-database.mjs')) reject();
  const allowedDemo = new Set(['DEMO_BACKEND_ORIGIN','DEMO_STOREFRONT_ORIGIN','DEMO_SERVICE_SHARED_SECRET']);
  for (const name of Object.keys(env)) {
    if (/DATABASE|RAZORPAY|^DIRECT_URL$|^PG|^VERCEL|^COMMERCEHUB_(PRODUCTION|TEST|SCHEMA)_/i.test(name) ||
        (/^DEMO_/i.test(name) && !allowedDemo.has(name)) ||
        (/^NEXT_PUBLIC_/i.test(name) && name !== 'NEXT_PUBLIC_COMMERCEHUB_PAYMENTS_ENABLED')) reject();
  }
  if (env.DEMO_BACKEND_ORIGIN !== APPROVED_BACKEND_ORIGIN ||
      typeof env.DEMO_SERVICE_SHARED_SECRET !== 'string' || env.DEMO_SERVICE_SHARED_SECRET.length < 48 ||
      /[\r\n<>]/.test(env.DEMO_SERVICE_SHARED_SECRET)) reject();
  let origin;
  try { origin = new URL(env.DEMO_STOREFRONT_ORIGIN); } catch { reject(); }
  if (origin.protocol !== 'https:' || origin.origin !== env.DEMO_STOREFRONT_ORIGIN || origin.username || origin.password ||
      origin.origin === PRODUCTION_ORIGIN || origin.origin === APPROVED_BACKEND_ORIGIN ||
      !/^[a-z0-9-]+\.up\.railway\.app$/.test(env.RAILWAY_PUBLIC_DOMAIN ?? '') ||
      origin.origin !== `https://${env.RAILWAY_PUBLIC_DOMAIN}`) reject();
  return { port: 8080, hostname: '0.0.0.0', host: origin.host };
}

function cleanPath(target) {
  if (!target.startsWith('/') || target.startsWith('//')) return null;
  const raw = target.split('?')[0];
  let path;
  try { path = decodeURIComponent(raw); } catch { return null; }
  if (/[\\%?#\u0000-\u0020]/.test(path) || path.includes('//') || path.split('/').some(s => s === '.' || s === '..')) return null;
  return path;
}

export function reviewRequestKind(target, method) {
  const path = cleanPath(target);
  if (!path) return 'deny';
  if (path === '/healthz' && !target.includes('?') && ['GET','HEAD'].includes(method)) return 'health';
  if (path.startsWith('/api/demo/')) {
    return !target.includes('?') && allowedDemoRoute(path.slice('/api/demo'.length), method) ? 'next' : 'deny';
  }
  if (!['GET','HEAD'].includes(method)) return 'deny';
  if (path === '/demo' || path.startsWith('/_next/static/') || path.startsWith('/images/')) return 'next';
  if (path === '/_next/image') {
    const params = new URL(target, 'http://review.invalid').searchParams;
    const image = params.get('url') ?? '';
    // Next's image optimizer can dispatch internal routes: permit local review images only.
    if (cleanPath(image)?.startsWith('/images/') && !image.includes('?') &&
        [...params.keys()].every(k => ['url','w','q'].includes(k) && params.getAll(k).length === 1)) return 'next';
  }
  return 'deny';
}
