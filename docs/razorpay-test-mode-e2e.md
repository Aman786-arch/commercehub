# Isolated Razorpay INR Test Mode verification

## Consolidated continuation result — 23 November 2026

**TEST MODE VERIFIED** for the retained isolated application order and the
scenarios below. This does not authorize deployment or indicate live-payment
readiness. Older sections below retain the preceding checkpoints as history;
their pending-capture and Dashboard-setup statements are superseded here.

- Reused the running local application, browser, relay and original temporary
  HTTPS URL. No infrastructure, fixture inventory or application order was
  recreated. Restricted-role physical preflight and five migration fingerprints
  passed against `commercehub_test`; no Production connection was used.
- Before interacting, read both stored gateway mappings directly. The older
  cancelled/expired application order had an attempted provider order and one
  failed payment. The current application order was unexpired; its provider
  order was `created` with zero payments. Stock was **3**.
- Continued the existing Checkout through Netbanking, HDFC Bank and the actual
  Razorpay mock-bank **Success** button, using the same CDP connection for the
  Checkout and popup. No callback was fabricated and no capture API or direct
  settlement write was used. No browser orchestration change was needed.
- Interrupted the browser's verification request and retained the actual
  provider callback privately. An authentic, HMAC-accepted `payment.captured`
  delivery arrived through the original HTTPS ingress before any local replay.
  It matched the payment returned by Checkout, INR currency and **12901 paise**.
  Its original bytes, signature and receipt timestamp remain private. The
  Dashboard delivery log was not inspected; authenticity is supported by the
  signed inbound event, observed flow and independently fetched provider state.
- Provider reads confirmed `status=captured`, `captured=true`, exact amount,
  currency and stored gateway mapping. The application became **PAID** via the
  webhook while browser verification remained interrupted. Durable payment
  evidence and exactly one inventory decrement were confirmed: **3 → 2**.
- Authenticated recovery of the original order returned HTTP 200,
  `ALREADY_SETTLED`. Submitting the actual provider-returned signature through
  the existing server verification route also returned HTTP 200,
  `ALREADY_SETTLED`; that route checks signature and refetches captured evidence
  before settlement. This verifies recovery when the webhook wins the race.
- Replayed the identical received bytes/signature through the HTTPS ingress
  twice. Both returned HTTP 200, `ALREADY_SETTLED`. Final database verification
  still found **one paid order, one capture and stock 2**, with its invariant
  passing. These two deliveries are explicit local replays, not additional
  autonomous Razorpay deliveries.
- Owned paid-order detail and history passed. Anonymous detail returned 401.
  A separate synthetic customer received 404 for another customer's detail,
  verification and recovery; its history excluded that order.
- Rotated the exposed disposable password through Better Auth `changePassword`
  in the guarded isolated runner, revoked prior sessions and confirmed old
  password rejection and new password acceptance. Credentials were never
  printed. Production accounts and credentials were untouched.
- Rechecked all ten HTTPS scope/signature/body-size restrictions successfully.
  Only the approved webhook relay is public; the development application remains
  bound to localhost. The URL did not change, so Dashboard reconfiguration was
  unnecessary.

Private evidence: `resume-audit.json`, `original-provider-delivery-private.json`,
`actual-browser-callback-private.json`, `postcapture-verification.json`,
`credential-rotation.json`, `checkout-verification.json` and
`database-verification.json` under ignored `.local/payment-e2e/`. The database
verifier assesses provider/database consistency separately from delivery
provenance; use the correlated postcapture report for webhook evidence.

This continuation changed `scripts/payment-e2e-local.mjs` to add guarded
read-only `--resume-audit` and supported-auth `--rotate-credential` modes. Local
private orchestration lives in `.local/payment-e2e/postcapture.mjs`. Existing
offline/mock suite results remain separate historical evidence and were not
rerun. `node --check scripts/payment-e2e-local.mjs`, focused ESLint on that
runner and `tsc --noEmit` passed. Authentic HTTP/browser checks above were run
against the retained local application; no large offline suite was repeated.

Still unverified in this authentic run: recovery as the *first* settlement
writer with the webhook delayed, concurrent provider redelivery, expiry after
capture, and authorization-only transitions. Existing offline coverage is not
upgraded to genuine provider evidence. No second charge was created solely to
exercise those alternatives. Merchant Dashboard delivery history and automatic
retry behavior were not directly inspected.

The `/demo` implementation preparation is updated in
[the main-site integration plan](main-site-demo-integration.md). No code was
pushed or deployed, no public payment flags were changed, and no Production
inventory, migrations, grants, roles or hosting settings were modified.

## Historical checkpoints

## Previous gateway-only evidence

Status: **PARTIALLY VERIFIED**. This is not live-payment readiness.

- Existing local credentials have the `rzp_test_` prefix. An actual authenticated
  Razorpay Orders API read returned HTTP 200. No live key was used.
- CommerceHub's existing `createRazorpayOrder` implementation created one real
  Test Mode order for **100 integer paise (INR 1.00)**. The returned currency was
  `INR`, amount was `100`, and status was `created`.
- This was a gateway-adapter check, **not authenticated application checkout**.
  It had no database connection, no synthetic inventory allocation and no payment
  capture. The existing receipt and provider reference are retained privately;
  do not create another order to retry this one.
- No authentic capture, Checkout success signature or delivered webhook has
  been verified. A localhost-only browser fixture was attempted, separately from
  the application. It stopped during `checkout-opening` with
  `CDP timeout: Runtime.evaluate`, without producing a success callback. Its
  diagnostics are local evidence, not an E2E pass. An interactive hosted
  checkout still needs verification; this timeout does not establish a defect
  in the application's payment backend.
- All **96 top-level focused offline tests** passed, including a nested payment
  hardening suite. These use synthetic provider responses and stores. Coverage
  includes exact INR integer amounts, new-USD rejection, signatures, captured
  evidence, ownership, CSRF, idempotency, replay, recovery and production guards.
- TypeScript and ESLint passed. The previously passed isolated PostgreSQL INR
  acceptance suite was not rerun; it is separate evidence and not proof of a
  real gateway transaction.

The safe summaries and private test references are under ignored
`.local/payment-e2e/`. Do not publish that directory or its browser profiles,
callback signatures, provider references or configuration files.

## Current application E2E evidence

The local runner is now implemented. It inspects retained data read-only, verifies
every physical test connection through the existing continuation preflight, and
injects only that checked test client into the existing handlers. Production
guards and the regular acceptance runner's restrictions are unchanged.

- Live restricted-role/TLS/schema preflight and all five fingerprints passed.
- Before fixture creation the retained database had 23 users, 28 orders, 17
  attempts and 28 variants. No retained evidence was reset or removed.
- One synthetic account registered through the existing auth implementation;
  separate auth/webhook secrets were generated privately. Delivery uses only
  the local file mailbox, never Gmail.
- One run-scoped INR variant has 12901 paise pricing and exactly three units.
- Actual browser authentication, application checkout and gateway initiation
  succeeded. One application order and one mapped Razorpay test order exist.
- The real Checkout UI visibly displayed its Test Mode ribbon and INR 129.01.
  No callback or payment result was fabricated.
- The driver now waits for installed handlers, defers the provider script, uses
  POST fallback and schedules clicks outside CDP evaluation. The opening timeout
  no longer blocked this flow. Profiles use a temporary directory outside
  OneDrive. A frame-tree-only signal missed the UI; its screenshot confirmed it.
- Provider reads found **zero captured payments**. The database had **zero paid
  orders**, quantity **3**, and a passing stock invariant.
- Actual local HTTP checks passed customer login and owned history, invalid
  Checkout signature (401), unsigned webhook (401), and owned recovery without
  captured evidence (409).
- Forty focused offline payment/isolation checks and two additional relay checks
  passed. TypeScript and ESLint passed. The prior 96-check batch and PostgreSQL
  acceptance suite were not repeated.

Private evidence includes `database-verification.json`, `http-checks.json` and
`application-checkout-private.png` under `.local/payment-e2e/`. These results do
not prove capture, authentic webhook delivery, successful recovery, duplicate
delivery or an exactly-once stock decrement.

## Current blockers and authorization boundary

The new secret is ready in ignored `.local/payment-e2e/environment-private.json`,
independent of the API secret. The operator authorized a temporary webhook-only
HTTPS ingress, which is now running. Its actual ephemeral URL and process ID are
recorded in ignored `.local/payment-e2e/ingress/state.json`; do not substitute the
public portfolio endpoint. **Paused for the operator's private Dashboard setup**:
no payment capture or authentic provider delivery has been verified.

The exact local handler URL is
`http://127.0.0.1:3819/api/payments/webhook`. The prepared webhook-only relay is
`http://127.0.0.1:3820/api/payments/webhook`; it blocks other paths, bounds input
and request rate, and forwards original bytes/signatures to the existing handler.
Cloudflare Quick Tunnel targets only that relay. The official cloudflared
2026.11.1 Windows executable was downloaded into the ignored local directory and
verified against the official SHA-256 release digest. No global installation,
service, Production domain or DNS setting was changed.

Ten public HTTPS negative checks passed: unrelated routes and non-POST methods
returned 404, missing/invalid signatures returned 401, and a 65537-byte body
returned 413. Limits remain 65536 bytes and 120 requests/minute. These checks are
not authentic delivery evidence. The full local application is not exposed.

The operator must configure one Test Mode `payment.captured` subscription using
the assigned URL. Current authorization does not expose the full app or permit
main-site demo deployment, Production or domain changes. Keep the local handler,
relay and tunnel running; the URL expires when its tunnel process stops.

Then the operator's Dashboard steps are:

1. Select **Test Mode → Account & Settings → Webhooks → Add New Webhook**.
2. Enter the actual approved HTTPS URL ending `/api/payments/webhook`.
3. Privately copy only `webhookSecret` from the local configuration into Secret;
   never share it or substitute the API key secret.
4. Subscribe to **`payment.captured`**, save, and confirm Test Mode auto-capture.
   Other event types do not settle orders in this implementation.
5. Complete the hosted test payment after the subscription is active. Correlate
   its actual delivery with the provider payment and stored attempt. Dashboard
   sample events are not evidence of an authentic capture.

No public payment-enabled deployment is authorized by this task. A dedicated
hosted test deployment or public tunnel needs separate explicit authorization;
do not relax Vercel Preview restrictions to obtain one.

## Safe continuation setup

Use only the approved independent `commercehub-test` Neon project, database
`commercehub_test`, direct pinned hostname, and restricted role
`commercehub_sql_runner_restricted`. Keep `sslmode=verify-full` and the existing
physical identity, certificate, role and schema checks. Never reset, replay
migrations, fabricate migration history or delete retained fixtures.

Local commands using the approved isolated database are:

```powershell
node scripts/payment-e2e-local.mjs --inspect
node scripts/payment-e2e-local.mjs --prepare
node scripts/payment-e2e-local.mjs --serve
# Separate terminal after provider interaction:
node scripts/payment-e2e-local.mjs --verify
```

`--inspect` is read-only. `--prepare` creates/resumes the run-scoped fixtures and
never resets stock. `--serve` binds localhost and enables payments only in its
sanitized child. `--verify` reads this run's state and provider payments, creating
no order or payment. Every command verifies physical connections. Do not run
bootstrap `--run` or empty-database `--preflight` against retained evidence.

Open `http://127.0.0.1:3819` and sign in with the private file's `email` and
`password`. The page resumes an unexpired pending order. Check recovery before
retrying payment. After webhook setup is authorized and complete, use supported
domestic test cards or mock netbanking Success/Failure, never a real card, bank
login or live QR payment. Keep the Test Mode ribbon visible. Use the interrupt
checkbox for the recovery scenario, then recover the original order.

To prepare only the local narrow relay (no public URL is created):

```powershell
node scripts/payment-e2e-webhook-relay.mjs
```

The implemented test harness selects only:

- The existing four `COMMERCEHUB_TEST_*` settings from `.env.test.local`.
  That file has a strict four-key allowlist; do not add Razorpay keys to it.
- The existing Test Mode key pair, loaded by explicit key selection rather than
  copying `.env.local` into the process. Never expose the API key secret to
  client code. Reject `rzp_live_` keys before any provider request.
- A separate matching Test Mode webhook signing secret and an approved public
  HTTPS origin. Configure the Dashboard in **Test Mode**, subscribe to
  `payment.captured`, and send it to `/api/payments/webhook` on that test origin.
- Test-only Better Auth credentials/origin and a local file mailbox for synthetic
  test users. Do not copy Production auth secrets, sessions or SMTP credentials.
- Payment enablement only within the isolated, explicitly reviewed local test
  process. Neither public Production flag may change. A `next start` production
  process is intentionally unsuitable because the portfolio policy blocks it.

Do not run the normal dev seed. Allocate a small, run-scoped INR fixture using
the existing guarded test pool and retain its initial quantity and identifiers
privately. Existing test rows and historical USD snapshots must remain intact.

## Required end-to-end evidence

| Scenario | Evidence still required |
| --- | --- |
| Authenticated INR checkout | Passed locally: actual customer session, cart, pending order and stored attempt; no forged session |
| Amount and provider order | Passed locally: application mapping and real provider Checkout displayed 12901 paise, INR |
| Success and capture | Complete hosted Test Checkout; re-fetch payment server-side and require matching order, amount, currency, `status=captured` and `captured=true` |
| Checkout signature | Validate the provider-returned signature using the stored gateway order ID and API secret; do not generate a signature yourself as proof |
| Webhook | Receive actual provider delivery; validate HMAC-SHA256 over the original bytes with the separate webhook secret; retain redacted delivery status |
| Exactly once | Record initial fixture stock, settle once, then verify PAID state, payment reference and quantity decreased exactly once |
| Duplicate/replay | Redeliver the same authentic event; require successful idempotent acknowledgement, unchanged stock and no second settlement |
| Failure/cancel | Use hosted mock failure and dismissal; verify no PAID state or stock change; do not assume cancellation means no eventual capture |
| Invalid evidence/ownership | Keep existing offline negative checks; exercise isolated authenticated HTTP routes with a second test user and tampered signatures; reject before settlement |
| Interrupted checkout | Interrupt callback after provider capture, then recover through the owned recovery route; reuse the original receipt/order and never create another payment blindly |
| USD compatibility | Reuse synthetic historical USD snapshots; preserve amounts/currency in recovery and reject new USD checkout; do not create a new real USD gateway order |

Persist only redacted pass/fail results in tracked documentation. Keep raw
provider references, callback signatures, webhook bodies and synthetic account
credentials private. Test callbacks signed locally prove only offline behavior;
they are not evidence of provider delivery.

## Merchant settings and demonstration

Confirm Test Mode auto-capture in the merchant Dashboard. Authorization alone
must never settle a CommerceHub order. For a demonstration, use the documented
domestic test cards or the mock netbanking Success/Failure page, never a real
card or bank login. Method availability remains account-dependent.

The intended product demonstration belongs inside the main luxury website,
not only in scripts or this local fixture. See the
[main-site demo integration design and gates](main-site-demo-integration.md).
After authentic E2E passes, implement its explicit demo route, separate auth and
backend/database boundary, and **Demo Payment — No Real Money Charged** notices.
Keep existing Production payment endpoints disabled and real inventory at zero.
No main-site demo deployment or integration has been claimed complete here.

References checked for this continuation:
[Razorpay Standard Checkout and Test Integration](https://github.com/razorpay/markdown-docs/blob/master/payments/payment-gateway/web-integration/standard/integration-steps.md),
[capture settings](https://github.com/razorpay/markdown-docs/blob/master/payments/payments/capture-settings.md),
[webhook validation, delivery and replay](https://github.com/razorpay/markdown-docs/blob/master/webhooks/validate-test.md).
