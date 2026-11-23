# Main-site interactive demo implementation

Infrastructure continuation: see [the exact topology and guarded operator
runbook](demo-infrastructure.md). The operator confirmed no demo resources exist.
Source preparation does not constitute a hosted PostgreSQL/payment pass.

The `/demo` source is implemented locally for review. Nothing has been pushed,
deployed, provisioned or enabled on public CommerceHub. The previously verified
Razorpay transaction and retained acceptance database were not reused or altered.

## Frontend

`src/app/demo/page.tsx`, its scoped stylesheet and
`src/components/demo-experience.tsx` provide the luxury collection, private bag,
order review, Test Checkout, recovery, confirmation and owned history. The main
header links to `/demo`. Every view retains **Demo Payment — No Real Money
Charged.** No real address, email, password or banking information is requested.
The three synthetic INR objects use existing local storefront photography.

`StorefrontProviders` excludes `/demo` from the regular authentication, cart and
browsing providers. Demo UI requests only `/api/demo/*`. It never imports the
storefront payment component or enables its public payment flag. A confirmed
receipt requires a server-returned PAID order; Checkout success alone cannot
render a confirmed purchase.

Without complete server proxy configuration, visitors can inspect a preview bag
but cannot create an order or open Test Checkout. No database/provider request is
made by that unconfigured boundary. Provider scripts load only for an active
demo session. Pending/uncertain payments retain their original order and offer
recovery. Server initiation independently checks existing provider payments to
prevent reopening Checkout when authorization/capture may still settle.

## Service boundary

Explicit route modules implement:

| Main-site route | Methods | Dedicated service route |
| --- | --- | --- |
| `/api/demo/session` | GET, POST, DELETE | `/session` |
| `/api/demo/catalog` | GET | `/catalog` |
| `/api/demo/cart` | GET, POST | `/cart` |
| `/api/demo/checkout` | GET, POST | `/checkout` |
| `/api/demo/orders` | GET | `/orders` |
| `/api/demo/orders/[id]` | GET, POST (cancel) | `/orders/[id]` |
| `/api/demo/payments/initiate` | POST | `/payments/initiate` |
| `/api/demo/payments/verify` | POST | `/payments/verify` |
| `/api/demo/payments/recover` | POST | `/payments/recover` |

There is no catch-all proxy and no frontend webhook forwarding route. The
separate service alone accepts `POST /webhooks/razorpay`, bounded to 65536 raw
bytes and protected by its independent Razorpay HMAC secret.

The proxy rejects unknown methods, query strings, cross-site requests, wrong or
missing mutation origins, non-JSON writes and bodies above 8192 bytes. It strips
storefront cookies, Authorization and all incoming identity/service headers.
Only the exact demo cookie is forwarded in an authenticated service header.
Redirects are forbidden and response size/time are bounded.

Each service hop signs version, method, exact path, body hash, timestamp, nonce,
canonical origin, session token and CSRF header with HMAC-SHA256. The service
checks the signature and 30-second time window, and atomically claims a unique
nonce in the demo database. Captured-event replays use the existing payment
idempotency rules, independently of service-hop replay protection.

## Authentication and inventory

Guest authentication is deliberate: each visitor explicitly starts a private
demo identity when adding their first object. There is no shared demo password.
The 256-bit opaque session credential is HttpOnly, SameSite=Strict, Secure on
HTTPS and scoped to `/api/demo`, with a 24-hour lifetime. Only its independent
keyed hash is stored in the dedicated database. The browser receives a CSRF
token bound to that credential, not the credential itself. Logout revokes that
session and clears the scoped cookie.

Session creation atomically allocates a separate synthetic user, three private
product variants and **3 units per variant**. A bag allows one unit of each of
the three objects, with a fixed **50000-paise per-order ceiling**, INR only.
The repository limits each identity to five order records while holding the
existing cart-owner transaction lock. Repeated checkout keys return the original
immutable snapshot. Availability is checked again during transactional settlement.

Repeated demonstrations use another explicit guest session with different
variant IDs. They do not replenish existing stock or rewrite paid orders.
Exhausted variants remain exhausted. No HTTP reset, replenishment or maintenance
endpoint exists. The acceptance fixtures, including the verified 3 → 2 inventory
record, are never reachable through this service.

Persistent limits are 300 service requests/minute overall, 60/session/minute,
10 session creations/minute and 500/day, 10 checkout attempts/session/minute,
15 provider operations/session/minute and 120 overall/minute, and 120 valid
webhooks/minute. Limits apply across processes through atomic PostgreSQL
counters. Hosting still needs request/connection limits before the Node service
to protect bandwidth and unauthenticated ingress.

## Reused payment implementation

Cart/order/payment Prisma adapters now expose explicit-client factories; their
default exports still use the unchanged storefront `getPrisma` guard. Settlement
functions accept an optional explicit client, validate evidence first and retain
the same row locks, durable capture inbox, expiry recovery, unique payment
references and atomic inventory transaction. Normal production routes retain
their existing disabled behavior.

Pure stock/quote calculation can be injected into the separate demo service.
Default storefront cart/pricing functions still reject production purchases.
The demo runtime is a separate production process, not a public server disguised
as `NODE_ENV=development`.

The purpose-specific gateway adapter accepts Test Mode keys only, bounds amounts
and provider responses, and never reads regular `RAZORPAY_*` variables. Checkout
verification, authentic webhook processing, captured-payment matching and
settlement/expiry rules reuse the verified core. Recovery verifies ownership
before any provider request, resolves uncertain creation by the stored attempt
receipt without blindly recreating an order, and independently fetches capture.
Cancellation refuses known authorized/pending/captured payments and uncertain
gateway creation. A capture racing cancellation remains subject to the existing
reconciliation rules.

## Configuration scopes

| Variable | Storefront server | Dedicated demo service |
| --- | --- | --- |
| `DEMO_BACKEND_ORIGIN` | Exact reviewed HTTPS service origin | Not needed |
| `DEMO_STOREFRONT_ORIGIN` | Exact canonical storefront origin | Same exact origin |
| `DEMO_SERVICE_SHARED_SECRET` | Independent random secret, at least 48 characters | Same private hop secret |
| `DEMO_SERVICE_RUNTIME` | Never set | `isolated-demo-v1` |
| `DEMO_SERVICE_ORIGIN` | Never set | Exact service HTTPS origin |
| `DEMO_DATABASE_URL` | Never set | Dedicated restricted-role URL, verify-full |
| `DEMO_DATABASE_HOST` | Never set | Reviewed pinned direct Neon endpoint |
| `DEMO_SESSION_SECRET` | Never set | Different independent secret, at least 48 characters |
| `DEMO_RAZORPAY_KEY_ID` | Never set | `rzp_test_` key only |
| `DEMO_RAZORPAY_KEY_SECRET` | Never set | Private Test Mode API secret |
| `DEMO_RAZORPAY_WEBHOOK_SECRET` | Never set | Separate secret, at least 32 characters |
| `PORT` | Existing hosting setting | Loopback service port, default 3830 |

No demo variable uses `NEXT_PUBLIC_`. The public Razorpay key ID necessarily
reaches the browser only in an owned, server-validated READY response, not as a
storefront deployment credential. No private provider key or webhook secret
crosses the service boundary.

The demo service refuses Vercel mode, regular database/provider credentials,
acceptance configuration, ambient PostgreSQL overrides, live keys, disabled TLS
verification, privileged roles and a production/acceptance database name. It
requires database `commercehub_demo`, role `commercehub_demo_runtime`, a separate
pinned direct endpoint, verified TLS/certificate identity on every physical
connection and a fingerprint-checked schema before serving requests.

See [the dedicated-service environment template](demo-service.env.example).
The root `.env.example` lists only the three optional storefront proxy settings.
Both existing production payment flags must remain **false**.

## Validation and infrastructure gates

Run `npm run test:demo` for isolated HTTP/service integration. Provider responses
and memory stores in that suite are explicitly synthetic. It covers auth,
CSRF/origins, idempotent orders, signatures, capture-only settlement, webhook-first
and recovery-first ordering, concurrent replay, stock, ownership, rate limiting,
service-hop replay and production endpoint isolation.

The separate `demo.postgres.test.ts` uses real Prisma adapters and row-locked
settlement against the dedicated demo database, with an explicitly simulated
provider. It is skipped unless `DEMO_INTEGRATION_CONFIRM=commercehub_demo` and the
dedicated runtime configuration pass. It never loads `.env.local`, falls back to
the acceptance database, runs migrations or resets inventory. It retains its
synthetic orders/payment evidence and revokes only its test sessions.

Required before a functional public launch:

1. Separately authorize/provision a dedicated demo Neon project/database and
   non-owner restricted runtime role. Apply the existing five fingerprinted
   migrations through a separately reviewed empty-demo provisioning workflow.
   Existing production migration commands intentionally cannot target this DB.
2. Review minimal table grants. Runtime needs synthetic catalog creation,
   session/cart/order/attempt writes and inventory updates; no CREATE, ownership,
   privileged membership or schema credentials. Order snapshot/capture triggers
   and unique constraints must remain intact. Startup verifies schema and TLS.
3. Configure separate service hosting with TLS, a reviewed reverse proxy to its
   loopback listener, ingress connection/body/rate limits, and secrets only in
   the scopes above. Start with `npm run demo:service`; do not load storefront
   `.env.local`. Package the Node/tsx dependencies, generated Prisma client,
   reviewed migration files and schema-verification helpers with the service.
4. Configure Test Mode auto-capture and `payment.captured` at the dedicated
   service's `/webhooks/razorpay`, using its independent secret. Do not reuse the
   temporary acceptance tunnel or route to Production payment endpoints.
5. Run the opt-in PostgreSQL integration suite, then a separate hosted smoke
   check that correlates provider, webhook and database state on the new service.
   The completed acceptance E2E remains valid; it was not repeated for this work.
6. Review scheduled retention for expired guest identities and synthetic data.
   Never delete immutable payment/order evidence as a stock reset. Set an
   explicit storage budget and review any cleanup separately; none runs here.
7. Obtain separate approval to publish both the storefront changes and dedicated
   service. Keep the existing production payment flags false, inventory and
   existing orders unchanged, and Preview restrictions intact.

Source is ready for code/UI review. Public interactive readiness remains gated
on the dedicated infrastructure and its PostgreSQL/hosted checks. No deployment
or provisioning is implied by the implementation.

## Changed source and review evidence

| Area | Files |
| --- | --- |
| Demo UI | `src/app/demo/page.tsx`, `src/app/demo/demo.css`, `src/components/demo-experience.tsx` |
| Main-site entry and provider separation | `src/components/header.tsx`, `src/app/layout.tsx`, `src/components/storefront-providers.tsx` |
| Enumerated frontend boundary | Nine `src/app/api/demo/**/route.ts` modules listed above |
| Contracts, proxy and security | `src/lib/demo/contracts.ts`, `config.ts`, `proxy.ts`, `security.ts` |
| Dedicated backend | `src/lib/demo/service.ts`, `repository.ts`, `gateway.ts`, `database.ts`, `runtime-policy.ts`, `scripts/demo-service.ts` |
| Focused integration fixtures/tests | `src/lib/demo/test-repository.ts`, `demo.integration.test.ts`, `demo.postgres.test.ts` |
| Explicit shared dependencies | `src/lib/cart/mapper.ts`, `service.ts`, `prisma-store.ts`; `src/lib/orders/pricing.ts`, `service.ts`, `prisma-store.ts`; `src/lib/payments/prisma-store.ts`, `prisma-settlement.ts` |
| Commands and configuration | `package.json`, root `.env.example`, `docs/demo-service.env.example` |
| Documentation | This report and `docs/main-site-demo-integration.md` |

Completed checks:

- TypeScript `tsc --noEmit` and full `npm run lint`: passed.
- Final production `npm run build`: passed with Vercel Production policy,
  synthetic settings, both storefront payment flags false and database sockets
  blocked. `/demo` was prerendered; all nine demo API routes compiled. Local
  environment files were restored and no publication command was run.
- 96 existing shared cart/order/payment/deployment regression cases passed in
  the focused regression batch; historical USD compatibility remains covered.
- Final demo batch: all 12 HTTP/service integration cases passed, including
  production-mode demo behavior and canonical Host handling behind Next.js.
- All 11 payment-hardening cases passed, including the actual default settlement
  exports, durable inbox/replay/rollback behavior and disabled Production routes.
- Dedicated PostgreSQL test: explicitly skipped because the new demo runtime is
  unconfigured. No retained acceptance database was used as a substitute.
- Local desktop/mobile browser QA passed collection, session creation, bag,
  immutable order, simulated provider confirmation, owned history across reload,
  logout, no horizontal overflow and zero runtime exceptions. Regular storefront
  APIs were not called. The provider script and database were simulated only for
  this UI check; it is not new authentic Razorpay evidence.

Ignored `.local/demo-qa/` contains the browser report and desktop/mobile previews.
Existing `.local/production-final/` contains the guarded production build log and
result using synthetic configuration with database sockets blocked. The build
runner restores local environment files after completion. These private/local
artifacts are not a public deployment or a replacement for the hosted checks.
