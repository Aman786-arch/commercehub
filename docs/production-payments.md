# Production Razorpay activation — inactive preparation

The Vercel storefront uses `commercehub_production` and its existing customer
accounts. Railway uses its separate demo database, guest sessions, `DEMO_*`
configuration and Test Mode provider profile. Never copy those credentials or
records into production. This release does not change either service's variables,
database records, permission grants or payment flags.

## Implemented contract

Existing authenticated checkout, owner-scoped attempts, bounded provider calls,
raw-body HMAC, authoritative capture verification, atomic settlement and recovery
are reused. New orders require INR and integer paise. Historical USD snapshots
are read/recovered in their original currency; new USD purchases are rejected.
Guest browsing/bags remain supported; production checkout requires signing in.

Production webhook: **POST https://commercehub-aman.vercel.app/api/payments/webhook**.
Railway's `/webhooks/razorpay` is a different endpoint and must remain separate.
Enable only the implemented settlement event, `payment.captured`. The API secret
is used for checkout callbacks; the dedicated webhook secret verifies the exact
original request bytes. Notifications trigger an authoritative provider fetch,
not trust in browser or webhook amounts. Captured evidence and stored mappings
must agree before settlement. Duplicate/concurrent deliveries use the existing
order/inventory locks, unique mappings and exactly-once commitment checks.

## Separate activation requirements — not authorized by this code deployment

1. Verify Live merchant activation/KYC, the approved production website and
   available payment methods with the actual Razorpay merchant account. Local
   tests and a successful Railway Test Mode transaction do not prove these.
2. Provision dedicated Vercel production-only `RAZORPAY_KEY_ID` (`rzp_live_…`),
   `RAZORPAY_KEY_SECRET`, and `RAZORPAY_WEBHOOK_SECRET` through the protected
   environment settings. Do not expose secrets, use `NEXT_PUBLIC_RAZORPAY_*`,
   copy `DEMO_*`, or put credentials in Git. The API secret must be at least
   20 characters; the independent webhook secret at least 32 characters.
3. Configure the **Live** webhook at the URL above for `payment.captured`, with
   the same dedicated webhook secret. Confirm automatic capture in the Live
   account. This implementation does not silently capture authorized payments.
   Independently correlate authentic provider delivery HTTP 200 with the stored
   order and payment before declaring webhook acceptance complete. No replay
   or payment is authorized by this document.
4. Review and separately authorize the additive permissions in
   `prisma/production-payments/001_permissions.review.sql`. It grants the current
   restricted runtime role the order/item inserts and payment-attempt writes
   that the portfolio deliberately lacks. Verify existing schema fingerprints,
   constraints/triggers, runtime TLS/identity and actual grants before applying.
   Do not reapply the original empty-database plans or reset any inventory.
   This release applies no SQL and changes no admin/OWNER permissions.
5. Resolve the current zero-cost **preview** shipping/tax policy and publish real
   fulfillment, returns/contact and purchasing terms. The existing quote uses
   zero shipping and tax; this code is not a determination that zero tax is
   correct. These business launch decisions are not inferred or fabricated.
6. Only after explicit final activation authorization and all checks pass, set
   `COMMERCEHUB_CHECKOUT_MODE=razorpay-live-v1` and both existing payment flags
   to exactly `true` on the production Vercel target, then build/deploy that
   reviewed configuration. Preserve `COMMERCEHUB_CATALOG_APPROVAL`, the pinned
   production runtime database, verified TLS, canonical authentication origin
   and existing email configuration. The mode, both flags, complete Live
   credentials, independent signing secret and exact production identities
   must all agree. Preview/development Live profiles fail closed.

Current disabled flags stay exactly `false`; the mode stays unset. Missing or
mixed credentials cannot initialize a payment. No configuration action above is
performed automatically. Provider settings remain UNVERIFIED without direct
merchant evidence.

## Verification and rollback

Use the existing focused payment, checkout, signature, webhook, recovery and
settlement tests plus `src/lib/payments/live-readiness.test.ts`. The new Live
tests use synthetic profiles and mocked provider responses with network/database
sockets blocked; they are not real merchant or database acceptance evidence.

Before activation, verify `/`, `/account`, `/admin` and the disabled payment
boundaries, deployed Git revision, unchanged configuration metadata and Railway
deployment identities. An authenticated customer browser session is needed for
full hosted checkout acceptance; do not fabricate one or create paid fixtures.

For this inactive release, rollback the Vercel alias to the prior healthy
deployment; retain the database, stock and all existing configuration. A future
Live incident can set `COMMERCEHUB_CHECKOUT_PAUSED=true` with separate operator
authorization. This stops new cart purchases, orders and payment initiation while
preserving authenticated verification, recovery and captured webhooks under the
same valid Live credentials/flags. It does not revoke already issued Razorpay
orders, so reconcile all existing attempts. Do not blindly disable
all settlement paths or roll back to portfolio code while money is in flight;
that operational cutover requires a separately reviewed procedure.

Provider references: [Standard Checkout](https://razorpay.com/docs/payments/payment-gateway/web-integration/standard/),
[integration and signature verification](https://razorpay.com/docs/payments/payment-gateway/web-integration/standard/build-integration/),
[go-live checklist](https://razorpay.com/docs/payments/payment-gateway/web-integration/standard/go-live-checklist/).
