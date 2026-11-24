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

### Credential staging before activation

`COMMERCEHUB_CHECKOUT_MODE=razorpay-live-staged-v1` permits the three dedicated
Live credentials in Vercel production while requiring both payment flags to stay
exactly `false`. This mode never permits payment initiation, verification,
recovery or webhook settlement. The existing catalog/cart purchase restrictions
remain enforced. It also rejects Test keys, partial credential sets, public
credentials and demo configuration. An empty credential set is permitted so the
supporting code can deploy before secure provisioning. Credentials must be
installed together and only as production-scoped Sensitive variables. Never
install them in either Railway demo service. Switching to this mode is credential
staging, not Live checkout activation.

The local masked-entry operator accepts credentials only through a private stdin
pipe. Its validation phase performs a read-only authenticated Orders API GET and
discards provider records. Successful API authentication is not evidence of KYC,
payment-method activation, the merchant agreement or capture settings. Its
separate provisioning phase uses existing Vercel authentication, refuses existing
variable conflicts, does not repeat provider authentication, and records only
metadata. It does not deploy, apply SQL, change flags or persist private inputs.

For a standard merchant account, the documented webhook automation found is a
Partner/sub-merchant API, not proof of access for this account. Use the merchant's
Live dashboard: Accounts & Settings → Website and app settings → Webhooks.
Prepare the exact Vercel URL and `payment.captured` event with the same separate
signing secret. Keep this new Live receiver disabled while the application is
staged (it returns 503). If the dashboard cannot save a disabled receiver, defer
creating it until the separately authorized controlled-test receiver is ready.
Preserve the existing Test Mode webhook. Do not generate test deliveries here.

In that same dashboard session, verify activated KYC/website, merchant agreement
acceptance, enabled Live payment methods and automatic capture. Record only
non-sensitive statuses; do not export API keys, account records or agreement data.

### Controlled real-payment preparation — NO-GO until separately approved

Proposed spending cap: **₹1.00 (100 paise)**, one transaction only, subject to
provider/method minimums and explicit owner approval. There is currently no
approved ₹1 production SKU, so this is a proposed cap, not a usable checkout
amount or permission to reprice a product. Zishan Robo's real ₹120,000 price and
60 units must not be changed to manufacture a small test. Select an approved
genuine SKU and exact server-derived total before requesting charge approval.

A controlled test also needs an explicit verified-owner allowlist across cart,
quote/order creation, payment initiation and settlement; the present staged mode
does not implement owner-only purchasing. Do not turn on global flags to run it.
Review production permissions and shipping/tax terms first. Existing account
authentication alone is not an owner-only gate. No database/permission change,
order, payment, capture or webhook replay is authorized by this preparation.

After separate authorization, expected evidence is one INR provider order mapped
to one CommerceHub attempt; authoritative CAPTURED payment for the exact amount;
valid raw webhook signature with authentic provider HTTP 200 delivery evidence;
one PAID settlement and one matching inventory decrement from a recorded baseline;
no additional charge or deduction on concurrent callback/webhook processing; and
admin fulfillment available only after those capture checks. This is an expected
verification plan, not a claim that the controlled test has run.

Staged rollback: restore the prior healthy deployment and preserve disabled flags.
Before any later rebuild of portfolio-only code, remove only the newly provisioned
staged-mode entry and the three dedicated Live variables using their recorded IDs;
that older policy forbids gateway credentials. Never remove Test credentials,
change paid records, reverse stock or apply destructive schema rollback.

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
