# Main-site Test Mode demo — implementation gate

Current infrastructure/provisioning and hosted E2E steps are recorded in
[the dedicated demo runbook](demo-infrastructure.md). Deployment is NO-GO until
its external authorization and genuine hosted validation gates are complete.
The currently prepared Railway review service is separate from the public storefront;
its settings and authorization sequence are in [the review preparation](demo-railway-review.md).
The public-storefront origin is not the approved isolated review origin.

**Implementation update:** `/demo` frontend, explicit proxy routes and a dedicated
demo service are now implemented locally. See
[implementation, configuration scopes and release gates](demo-implementation.md)
for the current review state. The planning snapshot below records the approved
design; its preparation-only statements are superseded by that implementation
report. No provisioning, push or deployment has occurred.

The requested product experience belongs on
`https://commercehub-aman.vercel.app`, within the existing luxury storefront.
The local E2E scripts are verification tooling, not the portfolio experience.

**Status: isolated Test Mode E2E verified; `/demo` source implemented locally.**
The existing order captured, the authentic webhook settled once, stock changed
3 → 2, and replay, recovery and ownership checks passed. Recovery was observed
after webhook settlement; a delayed-webhook first-writer recovery remains a
separate scenario. See the consolidated E2E report. No public deployment or
domain change is authorized. Do not interpret this design as permission to
enable the existing Production payment flags.

## Original approved implementation checklist

Implement locally in the following sequence. No new infrastructure is required
to review the UI and boundary contracts. A functioning public demo remains gated
on the dedicated backend and database authorization described below.

1. Add `src/app/demo/layout.tsx` with the existing luxury shell and persistent
   **Demo Payment — No Real Money Charged** notice. Add demo catalog, cart,
   sign-in, checkout, confirmation and history under this route only. Keep a
   visible pending/recovering state until the server reports captured settlement.
   Reuse presentation components, not real catalog/cart/session data hooks.
2. Add a typed `src/lib/demo/contracts.ts` for synthetic catalog, independent
   customer/session, cart quote, immutable INR order, READY payment initiation
   and settlement/recovery responses. Require integer paise and fixed INR;
   reject caller-supplied amounts, currencies and provider order mappings.
3. Add a fail-closed `src/lib/demo/config.ts` and a server-only backend client.
   An unset backend configuration must show an unavailable demo without making
   database/provider requests. Do not reuse `DATABASE_URL`, storefront auth
   secrets, existing payment flags or the acceptance database configuration.
4. Add explicit `src/app/api/demo/*/route.ts` handlers for catalog, auth, cart,
   checkout, owned orders, initiation, verification and recovery. Enumerate each
   route and method; do not add a catch-all arbitrary backend proxy. Authenticate
   the service hop and validate exact origins, CSRF, input size and rate limits.
   Reject caller-controlled target URLs and forwarded identity headers.
5. Define independent `commercehub.demo.session` cookies scoped to `/api/demo`,
   with HttpOnly, Secure and SameSite attributes and a separate backend audience.
   Forward only this cookie to the reviewed backend and rewrite only its allowed
   cookie attributes. Strip storefront cookies and Authorization from browser
   input. Never put backend service credentials or Razorpay secrets in client JS.
6. Build the separate demo backend around the existing reviewed payment and
   settlement services using an explicit dedicated database dependency. Give it
   its own reviewed runtime policy; retain the existing Production prohibition.
   Only its webhook endpoint receives raw Razorpay bytes/signatures. Do not
   forward webhooks through the main Production payment endpoint.
7. Add the storefront **Try demo checkout** entry only when the complete local
   experience is ready for review. Retain bounded synthetic stock, a configured
   per-order amount ceiling and quantity limits. Do not silently replenish stock
   or mutate the retained acceptance fixtures for visitors.

Required review checks before publication:

| Boundary | Acceptance check |
| --- | --- |
| Disabled configuration | No database/provider request, clear unavailable state |
| Environment | Production/acceptance database and live provider keys rejected |
| Sessions | Storefront and demo cookies cannot authenticate the other audience |
| Ownership | Second customer cannot read, verify or recover another demo order |
| Proxy | Unknown routes/methods, arbitrary URLs and forwarded identities rejected |
| Payment | Exact INR quote, provider-returned signature and captured evidence required |
| Consistency | Authentic webhook, replay and recovery preserve one stock decrement |
| Recovery ordering | Exercise webhook-first and delayed-webhook recovery-first paths |
| Presentation | Notices on every payment-related screen; responsive keyboard flow |
| Production | Existing payment flags stay false and portfolio checkout stays disabled |

The frontend, proxy and service source now implement this checklist locally.
Authorization to provision the separate public demo database, hosting or publish
remains outstanding. The retained E2E database is not used by the implementation.

## Proposed user flow

The main storefront offers an explicit **Try demo checkout** entry into `/demo`.
The demo retains the established luxury components and displays
**Demo Payment — No Real Money Charged** on its catalog, cart, checkout, provider
launch, confirmation and history. The real catalog keeps zero sellable inventory.

Inside `/demo`, visitors browse synthetic INR products, start a separate private
guest session, add available demo stock, complete real Razorpay Test Checkout and see
server-confirmed demo order history. A pending/recovering state must remain visible
until captured evidence settles. Dismissal or a browser success animation is not
proof of payment. Never silently convert a real-storefront session/cart/order into
a demo session/cart/order, or present a synthetic order as a real purchase.

## Isolation contract to implement after the E2E gate

- A dedicated demo backend and database, with separately reviewed target/TLS/role
  policy, hold all demo users, sessions, inventory, immutable INR orders and test
  payment evidence. The retained `commercehub_test` acceptance database is used
  for verification; public visitors must not gain access to its retained fixtures.
  Provisioning a public demo database/role requires separate authorization.
- The main site's `/api/demo/*` boundary forwards only enumerated demo operations
  to that backend. It is not a general URL proxy. The public Production server
  does not connect to the demo database or hold Razorpay credentials.
- Demo authentication uses an independent secret, session table, cookie name,
  cookie path and audience. Verify exact origins/CSRF at the user boundary and
  authenticate the main-site-to-backend hop. Do not trust arbitrary forwarded
  headers or reuse real-storefront cookies. Session identifiers, account history
  and payment ownership stay within their originating backend.
- Demo limits cover registration/login, cart writes, checkout/order initiation,
  recovery, provider calls and overall usage. Apply a fixed per-order INR ceiling,
  bounded stock/quantities, idempotency and a reviewed replenishment/retention
  policy. Do not add an unrestricted stock reset or public database maintenance API.
- Razorpay secrets and raw webhook verification belong only to the demo backend.
  Test-prefix credentials and the exact demo database identity are mandatory.
  A public demo runtime needs a distinct reviewed fail-closed policy; setting
  `NODE_ENV=development` on a public server is not an acceptable workaround.
- Existing Production database guards, both false payment flags, disabled payment
  endpoints, Preview restrictions and historical USD snapshots remain intact.
  New demo orders remain INR-only; no FX conversion or new USD checkout is added.

## Required release gates

1. Observe authentic Test Mode capture and server-returned signature verification,
   actual provider webhook delivery, exactly-once stock decrement, duplicate
   delivery and interrupted callback recovery in the local isolated environment.
2. Review the purpose-specific public demo backend policy and main-site boundary,
   including two-user ownership, CSRF, cross-environment credential rejection,
   replay/concurrency, rate limits and the luxury demo UI.
3. Obtain authorization for dedicated hosting/database setup and the Test Mode
   webhook configuration. Never route test callbacks to the existing disabled
   Production payment endpoint.
4. Obtain separate approval to publish/deploy the reviewed main-site integration
   and demo backend. Verify both independently; no live-money readiness is implied.

See [current E2E evidence and operator commands](razorpay-test-mode-e2e.md).
