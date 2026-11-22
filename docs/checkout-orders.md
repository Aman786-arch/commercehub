# Phase 6A: checkout and order foundation

> Current policy: all new commerce is INR-only. Legacy USD catalog entries are not sellable; historical USD orders/attempts retain their original currency and amounts. The older USD-specific sections below record prior implementation history. See the INR cutover section in docs/database.md for current pricing and rollout.

## Activation and scope

The additive [migration SQL](../prisma/migrations/20261118010000_checkout_orders/migration.sql) was generated offline and has now passed all 14 PostgreSQL acceptance checks after application **only to disposable commercehub_test**. It remains unapplied to commercehub_dev. Only isolated synthetic test fixtures were created/changed; no existing application users, catalog, inventory, carts or credentials were changed. See [migration and test results](checkout-migration-review.md). Prior migrations and project configuration are preserved. Missing checkout/order tables produce a generic unavailable state, without mock fallback. Review dependencies, especially the Phase 5 cart migration, before any approved development activation.

Checkout at `/checkout` requires authentication and supports contact details, new or saved shipping addresses, item summaries and server-calculated totals. `/orders` lists the customer's orders (20 per page); `/orders/[id]` shows immutable snapshots and permits cancellation while pending. Cart and Account link to the new flow. Guest carts remain local and merge through the existing implementation before checkout loads. No Razorpay/payment integration, order confirmation email, stock reservation, order fulfillment, refund or password-reset feature is included.

**Not production launch-ready:** shipping and tax are visibly labeled zero-cost **preview** amounts under `foundation-inr-preview-v2`. They must be replaced with approved delivery/tax policies before payments. New orders require INR paise; USD and mixed-currency bags are rejected rather than converted. Historical USD snapshots retain USD integer cents. Initial address support is US, IN, GB, CA and AU; validation checks format, not deliverability or tax jurisdiction.

## Models and immutable snapshots

- **Address:** UUID ID, User owner, bounded recipient/street/city/region/postal/country fields, timestamps and owner/creation index. Saving is optional, limited to 20 per owner, and transactional with successful order creation. Selecting a saved address always rechecks ownership. No address update/delete API is introduced in this phase.
- **Order:** UUID ID and required User owner; owner-scoped unique idempotency UUID, normalized request hash, server quote hash, unique active-checkout fingerprint, sealed snapshot flag, status/version, integer monetary totals and currency, pricing-policy version, contact/shipping snapshots, optional address-book pointer, timestamps/deadline and reserved payment/stock-commit evidence fields. Financial/contact/ownership snapshots cannot be rewritten. Removing an address-book row later can null only the pointer, not historical shipping details.
- **OrderItem:** UUID ID, Order/Variant foreign keys, unique `(orderId, variantId)`, product ID/name/slug, variant name/SKU, image/alt, quantity, unit amount, currency, line total and creation timestamp. Names, prices and shipping data do not track later catalog/address changes. Variant hard deletion is restricted; archive catalog records instead.

The migration adds the enum, three tables, nine secondary indexes, foreign keys, money/contact checks and three trigger functions, with a fixed public search path, inside BEGIN/COMMIT. No existing table columns or records are rewritten. Prisma cannot represent the custom CHECK/trigger rules; retain and review the SQL additions in future migrations.

Snapshots are built while unsealed, then sealed in the same transaction. A deferred constraint trigger prevents committing incomplete/empty/unsealed orders, inconsistent item totals/currencies or more than 100 items. Item snapshots reject UPDATE/DELETE and further INSERT once sealed. Order updates allow sealing, controlled state changes, and address-pointer nulling after address deletion. Order deletion is blocked. These retention constraints require an explicit, reviewed PII anonymization/retention process before production; there is no deletion/redaction workflow in 6A.

## Server-side pricing and idempotency

`GET /api/checkout` loads the current owner's cart, current active variants/products/inventory, owned saved addresses and normalized account email. No address/contact PII is stored in localStorage/sessionStorage or logs. Empty/unavailable bags produce an actionable issue. Unavailable items or quantities above stock reject checkout; they are never silently clipped. Bounds are 100 variants, quantities 1–99 and monetary amounts within PostgreSQL Int range. Product data, SKU, images, quantities, integer prices/currency and totals come only from database reads.

The quote hash binds the owner and sorted canonical item/price/policy snapshot. `POST /api/checkout` accepts only an idempotency UUID, that quote hash, contact fields, and either a new validated address or an owned saved address ID. Client totals, quantities/items, currency, User IDs, status or payment evidence are rejected. Creation reprices/revalidates the cart and requires the quote hash to match, so changed prices/items require review. Hashes are server consistency checks, not authentication credentials.

Checkout uses the **same transaction-scoped per-owner PostgreSQL advisory lock as cart writes**, so cart updates and checkout snapshot creation are serialized. Inside one Prisma transaction it checks an existing owner/idempotency key, checks the current quote and active fingerprint, optionally saves an address, inserts the order/items and seals the snapshot. Bulk item insertion avoids one network round trip per item. Serialization/deadlock errors are retried up to three times; all other failures roll back.

An identical accepted key returns its original snapshot even if prices, stock, cart or status subsequently change. The same key with different normalized details gets `409`. A different key for the same active cart snapshot also gets `409` with a link to that owner's pending order; it does not create another record. Cancel the pending order first to intentionally submit a new one. The active guard is released only by a controlled terminal/payment transition. Order creation never deletes cart items or decrements stock.

The browser retains a request key and frozen payload in memory for ambiguous failures, offers **Retry the same request**, and keeps contact fields frozen until a definitive result. No checkout PII or payment/session credentials enter browser storage. If the page is reloaded and the key is lost, the active-order guard plus order history allows recovery. New server quotes do not overwrite an unresolved request. An account/session switch discards the old form; focus revalidation temporarily hides it while preserving same-session edits.

## Ownership, CSRF and private rendering

Every checkout/order API independently reads the actual Better Auth session with cookie caching/refresh disabled. All lookups and pagination cursors include the server-derived User ID; unknown and another customer's order/address use indistinguishable `404` responses. No client User ID is trusted. `X-Checkout-Session` must also match that authenticated session UUID, preventing stale requests from an earlier login acting under a new account cookie. It is a concurrency precondition, never a bearer token.

POST mutations require exact Origin, JSON content type and acceptable Fetch Metadata. Body reads are bounded to 8 KiB including streamed payloads. Persistent HMAC-keyed limits use the existing AuthThrottle: 10 writes/customer/minute, 60 writes/trusted-IP/minute (otherwise shared), and 120 API reads/customer/minute. Database errors are sanitized. API responses are private/no-store, vary by Cookie/Origin, and add no CORS permission. Public histories expose only summary fields; no request hashes, payment evidence or owner IDs are returned.

Protected pages read sessions/data only after `connection()` behind Suspense. Dynamic order-detail paths also require a root Suspense boundary around the existing pathname-reading client providers in Next.js 16. Configuration and caching flags remain unchanged; no database query runs during static generation. Private server-rendered views are session-bound, hidden during confirmation, and discarded on a confirmed account/session switch. Root session handling now treats checkout/order routes as protected and preserves the existing single redirect for expired sessions. Auth/password/OTP/verification/logout behavior remains in place.

## State machine and payment boundary

| Transition | Authority and guard |
| --- | --- |
| New → PENDING_PAYMENT | Authenticated, validated server checkout only; unsealed construction then sealed snapshot. |
| PENDING_PAYMENT → CANCELLED | Owning customer; status/version compare-and-set; idempotent repeated cancellation. No stock/cart/payment effects. |
| PENDING_PAYMENT → PAID | Reserved for a future trusted verified-payment transaction. No such API/adapter exists in 6A. DB shape requires unique payment reference, verification and inventory-commit timestamps, version increment, nonexpired deadline and released active key. |
| PAID → FULFILLED | Reserved for a future authorized fulfillment process, with preserved payment evidence, fulfillment timestamp and version increment. No customer endpoint permits this. |
| Other/backward transitions | Rejected. Paid cancellation/refunds are out of scope. |

Evidence columns are **not proof** of a real payment. A privileged database operator could fabricate metadata; only a future trusted integration can validate provider evidence. Current application code never populates them, marks an order paid/fulfilled, changes inventory or removes purchased cart items. The only customer action is pending cancellation.

Pending orders expire after 30 minutes for future payment acceptance, but do not reserve inventory. Both `paymentVerifiedAt` and the actual `clock_timestamp()` must be strictly before `expiresAt`; equality or a transaction crossing the deadline is rejected. Multiple customers can therefore hold pending orders for the same last item. There is no expiry worker or automated cleanup: expired records remain pending and the owner can safely cancel them to release the active-checkout guard, then start another checkout with a new idempotency key. Retrying the old key returns the original cancelled snapshot. GET requests do not silently cancel/delete orders or change carts. Cancellation is not a refund. See [deadline review and isolated PostgreSQL regressions](checkout-migration-review.md).

## Required later payment design

Before enabling any payment, add a trusted provider adapter and durable payment-event/attempt storage. Verify signature/origin, provider reference/event uniqueness, amount, currency, order/customer mapping and deadline. Do not accept a client success flag or browser callback as evidence.

Use one transaction with a consistent lock order: owner cart advisory lock, order row/CAS version, then inventory rows sorted by variant ID. Recheck immutable order amounts and acceptable status/deadline; conditionally deduct each stock row only if sufficient. If any deduction fails, roll back everything and reconcile/refund the provider transaction through a reviewed workflow. Only then atomically persist verified payment/stock evidence and PAID, and remove **only purchased quantities** from the current cart while preserving items/quantities added since order creation. Duplicate events return the existing result without another deduction. Fulfillment must require an authorized operational role and paid evidence. None of this stock/payment logic is executed in Phase 6A.

## Checks and limits

```powershell
npm.cmd run db:validate
npm.cmd run test:orders
npm.cmd run test:orders:production
npm.cmd run test:cart
npm.cmd run test:auth
npm.cmd run test:catalog
npm.cmd run lint
npm.cmd run typecheck
npm.cmd run build
# Running local production/dev server; no credential changes required:
node --import tsx scripts/test-checkout-browser.mjs http://127.0.0.1:3010
```

Order tests use isolated transactional memory data. They cover stored pricing/currencies, stock/status/quantity/overflow limits, address/contact validation, immutable snapshots, same/different-key concurrent requests, ownership/foreign addresses/cursors, rollback, cancellation and forbidden state changes, expiry semantics, CSRF, stale sessions, throttling, no-store data minimization and streamed input bounds. No existing Neon customers/catalog/cart records are used as mutable fixtures.

The Chrome check exercises real anonymous protection on `/checkout`, `/orders` and `/orders/[id]`, then renders the actual presentation components with actual built styles and fake data for desktop/mobile checks and screenshots in ignored `.local/checkout-qa/`. It is a **static layout fixture**, not an authenticated checkout submission or full controller/payment integration test. Auth/cart regression suites remain separate. No test sends real email or creates a live order.

Prisma validation and offline SQL generation do **not** execute the custom PostgreSQL triggers. The separate authorized PostgreSQL acceptance run now validates SQL compilation, tested trigger/FK/deferred constraint behavior and real multi-connection checkout idempotency on commercehub_test (all 14 checks passed). Authenticated browser submission, full address-retention workflows and future provider reconciliation remain outside that suite. See the [exact coverage and limits](checkout-migration-review.md); this does not validate a commercehub_dev deployment or real payments.

## Before migration/launch review

1. Review the exact SQL, all prerequisite migrations/target schema, snapshots/sealing/version rules, unique active/request/payment keys, and FK/retention semantics. Confirm public-schema function privileges and connection-pool transaction/advisory-lock behavior. Review backups and recovery.
2. Approve a disposable PostgreSQL database and validate the migration and triggers there, including invalid snapshot/amount/currency/state edits, concurrent multi-connection creates/cancels, rollback, foreign ownership and saved address deletion. Do not use existing Neon customer/catalog records for destructive tests.
3. Test authenticated browser submission, lost-response retries, history pagination, cancellation, guest-to-account merging and account switching on that isolated database. Confirm pending orders leave carts/inventory unchanged and fields survive same-session focus checks.
4. Define delivery countries/rates, real tax handling, limits, expiry cleanup, PII retention/redaction, customer communications, payment failure/refund/reconciliation and authorized fulfillment before enabling purchases. Keep Razorpay/payment integrations out of this phase.

Migrations were applied only to disposable commercehub_test during the separately authorized acceptance run. Nothing was applied to commercehub_dev; no database reset or credential change was performed, and nothing was committed, pushed or deployed.

## Files changed in Phase 6A

- `prisma/schema.prisma`
- `prisma/migrations/20261118010000_checkout_orders/migration.sql`
- `src/types/order.ts`
- `src/lib/orders/policy.ts`
- `src/lib/orders/pricing.ts`
- `src/lib/orders/service.ts`
- `src/lib/orders/prisma-store.ts`
- `src/lib/orders/http.ts`
- `src/lib/orders/server.ts`
- `src/lib/orders/test-store.ts`
- `src/lib/orders/orders.test.ts`
- `src/app/api/checkout/route.ts`
- `src/app/api/orders/route.ts`
- `src/app/api/orders/[id]/route.ts`
- `src/app/checkout/page.tsx`
- `src/app/orders/page.tsx`
- `src/app/orders/[id]/page.tsx`
- `src/components/customer-area.tsx`
- `src/components/commerce-shell.tsx`
- `src/components/checkout-fields.tsx`
- `src/components/checkout-form.tsx`
- `src/components/order-summary.tsx`
- `src/components/order-actions.tsx`
- `src/components/cart-contents.tsx`
- `src/components/customer-session.tsx`
- `src/components/storefront.tsx`
- `src/app/layout.tsx`
- `src/app/account/page.tsx`
- `src/app/globals.css`
- `scripts/test-orders-production.mjs`
- `scripts/test-checkout-browser.mjs`
- `package.json` (test commands only; no dependency/lockfile changes)
- `README.md`
- `docs/persistent-cart.md`
- `docs/checkout-orders.md`

Pre-existing uncommitted work is preserved. Real environment files and all earlier migrations are untouched.

## Razorpay API and recovery hardening (pre-INR implementation history)

The operator confirmed that the isolated PostgreSQL acceptance suite passed all
settlement, inventory, idempotency, expiry/cancellation and reconciliation checks.
The API hardening batch preserves those order/inventory transactions and all five
reviewed migration files/fingerprints. All amounts remain USD integer cents.

Payment initiate, verify and recover POSTs now share the configured exact-origin
check, Fetch Metadata sibling/cross-site rejection, fresh server authentication,
strict request fields, streamed 4096-byte JSON limit, existing persistent HMAC-keyed
network/customer throttles, sanitized errors and private no-store responses. No
browser user ID, amount, currency or gateway order ID can authorize settlement.
POST /api/payments/recover accepts only an owned commerce order ID and independently
reads captured payment data from the test gateway before invoking settlement.

Verified capture evidence is committed separately in the existing PaymentAttempt
before settlement: gatewayPaymentId, verifiedAt and VERIFICATION_PENDING form a
durable per-attempt capture journal. The immutable order/attempt snapshots validate
its order, amount and USD currency under the same order row lock as settlement.
Duplicate captures preserve terminal evidence; conflicting IDs are rejected. A
later transaction rollback does not erase this journal. Settlement has one bounded
retry for allowlisted temporary database failures. P2028 and unknown errors remain
non-2xx rather than being silently relabelled or retried with uncertain outcomes.
Expiry guard failures still reconcile in a new transaction without decrementing
inventory. Recovery always re-fetches authoritative capture details.

Webhooks authenticate original bounded raw bytes before the persistent signed-
delivery throttle, then re-fetch payment state and validate it against stored
snapshots. Captured deliveries receive success only after settlement or durable
reconciliation succeeds. Processing failures return 503 for provider replay.
Idempotency uses the immutable gateway/payment identity and unique attempt fields,
not an unsigned event-id header. This is a capture journal, not a general webhook
payload archive or a background job queue. An unavailable database cannot durably
accept evidence; those deliveries intentionally remain non-2xx.

Initiation reserves once before contacting the gateway. An ambiguous create is
never repeated. Retry can look up that exact receipt (the attempt UUID), require
one matching USD order and persist its mapping idempotently. A paid gateway order
becomes verification-pending, never another ready-to-pay checkout. Empty, duplicate
or mismatched lookup results stay unresolved. The recovery endpoint can discover
an orphaned mapping by receipt and one captured payment by gateway order, including
expired/cancelled commerce orders; those orders reconcile rather than becoming paid.
Multiple captures, conflicting payment identities and refunds need operator review.

The payment screen offers a status-recovery action without opening another
checkout, and does not load the Razorpay script while the public flag is disabled.
Both COMMERCEHUB_PAYMENTS_ENABLED and NEXT_PUBLIC_COMMERCEHUB_PAYMENTS_ENABLED remain
false in application configuration. Offline tests may enable only a synthetic
child's handler with mocked fetch/database dependencies; they use no real keys.

Readiness requires a separately authorized test-mode end-to-end run with the exact
application origin, matching rzp_test API keys and webhook secret, public HTTPS
webhook reachability, and account approval for USD/international test payments.
No provider account capability is assumed from offline tests. Razorpay delivery
retries are finite (documented as 24 hours); sustained outages require dashboard
redelivery/operator review or authenticated recovery. There is no unattended
background retry worker. No real gateway API, database change or deployment was
performed by this hardening batch.

Provider references: [webhook retry/idempotency contract](https://github.com/razorpay/markdown-docs/blob/master/webhooks/best-practices.md),
[receipt-filtered order lookup](https://github.com/razorpay/markdown-docs/blob/master/api/orders/fetch-all.md),
[order payment lookup](https://github.com/razorpay/markdown-docs/blob/master/api/payments.md).

Validation for this batch: 197 top-level offline tests passed, including the
server-hardening wrapper's eight synthetic cases and the existing Prisma lifecycle
wrapper. TypeScript, ESLint, JavaScript syntax, production build and all five
migration fingerprints passed. The production build required removing unsupported
route-runtime declarations under Next.js cacheComponents, then a sandbox-external
rerun to permit cleanup of generated .next assets. No deployment followed.

Changed files are the initiate/verify/webhook routes and new recover route;
payments http.ts/http.test.ts/server.ts/service.ts/prisma-store.ts/
prisma-settlement.ts/razorpay.ts/request-security.ts/verification.ts/
checkout-dependencies.ts/settlement-recovery.ts and its tests, payments.test.ts,
webhook.test.ts; razorpay-checkout.tsx; payment-hardening.test.mjs and
payment-hardening-cases.mjs; and this document. Existing unrelated work is preserved.

The code is ready for a controlled, separately authorized Razorpay test-mode
end-to-end run after credentials, USD account capability and webhook delivery are
confirmed and both flags are deliberately enabled in that test environment (the
public flag requires a rebuild). They remain disabled in the current application.
The new API/journal/recovery path was not re-executed against Neon in this batch;
the operator's earlier PostgreSQL acceptance result covers the existing settlement
core. Test-mode end-to-end validation remains a release gate.
