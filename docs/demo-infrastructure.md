# Dedicated demo infrastructure and hosted E2E runbook

**Railway update:** The operator now reports the dedicated Neon database initialized,
migrations/schema checks PASS and restricted runtime grants applied. For the selected
Railway backend topology and exact settings, use [demo-railway.md](demo-railway.md).
For the separate Railway review frontend, current sealing-metadata limitations and the
proposed origin correction, use [the review preparation](demo-railway-review.md).
The original Linux/Nginx plan and historical pre-provisioning results below are retained
as evidence; they do not describe the current database provisioning status. No hosted
Railway deployment or new payment E2E is claimed.

**Assessment: NO-GO for deployment. Offline preparation complete; resources are not provisioned.**
The operator confirmed this on 23 November 2026. No project, role, database,
host, DNS record, webhook subscription or deployment was created or changed.
No database mutation or new Razorpay transaction was performed. Existing UI
work and the previous authentic acceptance E2E remain intact.

## Exact topology to authorize

```mermaid
flowchart LR
  B[Browser /demo] --> F[Storefront Node server: /api/demo allowlist]
  F -->|HTTPS 443 + signed hop| N[Dedicated demo host: Nginx TLS]
  R[Razorpay Test Mode] -->|HTTPS 443: /webhooks/razorpay| N
  N -->|loopback 127.0.0.1:3830| S[Demo Node service, production mode]
  S -->|verified TLS 5432, pinned direct endpoint| D[New Neon project commercehub-demo / database commercehub_demo]
  S -->|HTTPS 443, Test keys only| R
  O[Private operator migration process] -->|verified TLS, schema-owner role| D
```

- New independent Neon project: **`commercehub-demo`**, not a production or
  acceptance branch/clone. Initial administrative database: `neondb`.
- Application database: **`commercehub_demo`**.
- Runtime login: **`commercehub_demo_runtime`**, non-owner, no administrative
  membership/CREATE/schema privileges. Explicit table grants only.
- Migration login: **`commercehub_demo_schema_owner`**, restricted PostgreSQL
  role owning only the new demo database/schema; never installed in an app.
- New or expressly authorized dedicated Linux host with Node 22-compatible
  containers, Docker, Nginx and trusted TLS. A **2 GiB host is an initial review
  budget**, not a capacity guarantee; approve actual provider/region/cost and
  benchmark before launch. Put it near the new database. Neither endpoint is
  assigned yet; `<DEMO_SERVICE_HOST>` and `<DEMO_REVIEW_HOST>` are placeholders.
- Public ingress: TLS 443. Restrict administrative SSH to the operator network.
  Node ports 3830 and 3000 bind loopback only and are not publicly published.
- Keep frontend/backend clocks synchronized; signed hops have a 30-second window.
- Runtime service egress: direct Neon TLS 5432 and Razorpay HTTPS 443. No
  connectivity/credentials for `commercehub_production` or `commercehub_test`.

A hosted review journey requires a **separate review frontend**, not a relaxed
Vercel Preview. The prepared review container runs Next in production mode on
`127.0.0.1:3000`; a second TLS virtual host exposes only `/demo`, its static
assets and the enumerated `/api/demo/*` routes. Its database socket preloader
blocks PostgreSQL/Neon connections. It holds no database/provider credentials.
The existing public CommerceHub deployment remains unchanged during review.

`DEMO_STOREFRONT_ORIGIN` must equal the review origin on both review frontend
and backend during that stage. The backend permits one exact origin, not a
wildcard. Cutover to `https://commercehub-aman.vercel.app` is a separately
authorized configuration/publication step. A review-host capture does not prove
the final public URL; perform a minimal final-URL smoke after approved cutover.

## Scope of secrets and configuration

**All three frontend variables are server-only**, including the two origins:

| Scope | Configuration |
| --- | --- |
| Storefront/review frontend server | `DEMO_BACKEND_ORIGIN`, `DEMO_STOREFRONT_ORIGIN`, `DEMO_SERVICE_SHARED_SECRET` |
| Dedicated backend runtime only | `DEMO_SERVICE_RUNTIME=isolated-demo-v1`, `DEMO_SERVICE_ORIGIN`, `DEMO_STOREFRONT_ORIGIN`, `DEMO_SERVICE_SHARED_SECRET`, `DEMO_DATABASE_HOST`, `DEMO_DATABASE_URL`, `DEMO_SESSION_SECRET`, `DEMO_RAZORPAY_KEY_ID`, `DEMO_RAZORPAY_KEY_SECRET`, `DEMO_RAZORPAY_WEBHOOK_SECRET`, `PORT=3830`, `NODE_ENV=production` |
| Private migration process only | `DEMO_SCHEMA_PREPARATION=empty-demo-v1`, `DEMO_SCHEMA_DATABASE_URL`, `DEMO_DATABASE_HOST`, `NODE_ENV=production` |
| Browser evidence helper only | `DEMO_STOREFRONT_ORIGIN`, loopback `DEMO_E2E_CDP_URL`; no database/provider/hop secrets |

Keep **both existing payment flags false** in every deployment. Never introduce
`NEXT_PUBLIC_DEMO_*`. The new build/runtime scope guard rejects backend secrets
in the storefront and public-prefixed demo settings. `server-only` protects the
proxy configuration import. No secret is added to `next.config.env` or returned
to a client. Only the public Test key ID reaches an authenticated READY response.

Use independent random hop/session/webhook secrets as required by the templates.
Keep runtime/Test API secrets on the backend host; run PostgreSQL and payment
evidence commands there with its protected environment file. Migration secrets
belong only to the operator's one-time process. Never place profiles in an image,
source archive, chat or client bundle. Use separate processes for the schema and
service profiles; do not merge them. Node `--env-file` loads only the named file,
not the developer `.env.local`.

Templates: [service](demo-service.env.example), [schema operator](demo-schema.env.example).
Generate values privately with a password manager, not in command arguments or
published logs. URL-encode database passwords within the protected profile.

## Commands safe to run before external authorization

From the repository, with no private demo profile installed:

```powershell
npm.cmd run demo:infra -- --inventory
npm.cmd run demo:infra -- --plan
npm.cmd run demo:infra -- --schema-preflight
npm.cmd run demo:infra -- --runtime-preflight
npm.cmd run demo:evidence -- --check-config
npm.cmd run demo:check-https
```

These were run. Inventory found no configured demo resources. The plan generated
the five unchanged migration fingerprints and a minimum runtime-grant script in
ignored `.local/demo-infra/`. Database/HTTPS/evidence checks reported
**UNCONFIGURED**, not PASS. No physical database or provider connection was made.
An UNCONFIGURED result or a skipped test is never a release gate pass.

## Provisioning steps — require separate explicit authorization

1. Approve the new project, Linux host/provider/region/budget and two hostnames.
   Create the **new** Neon project `commercehub-demo` with default `neondb`.
   Record its project ID and direct endpoint privately; verify it is not either
   retained project and contains no copied production/acceptance records.
2. Connect only to that project's default administrative database with a trusted
   PostgreSQL client and verified TLS. The SQL role template is deliberate:
   Neon roles created through management interfaces can carry administrative
   membership; SQL-created roles permit explicit restricted grants.
   [Neon role documentation](https://github.com/neondatabase/website/blob/main/content/docs/manage/roles.md).
3. Review `services/demo/bootstrap.psql`. Its **read-only guard runs first**:
   expected direct host, fresh `neondb`, no production/test/demo databases, no
   demo roles and no public relations. It aborts before creation if any check
   fails. Then, only after bootstrap authorization, run:

   ```text
   psql "host=<NEW_DIRECT_HOST> dbname=neondb user=<NEW_PROJECT_ADMIN> sslmode=verify-full" --set=demo_expected_host=<NEW_DIRECT_HOST> --file=services/demo/bootstrap.psql
   ```

   Passwords are prompted interactively. No password is a shell argument. The
   file creates two new restricted logins and the new database only. No reset,
   clone, drop or migration baseline is included. A partial failure requires
   investigation; do not rerun blindly or delete evidence.
4. Store the new schema-owner URL using the schema template. In a clean operator
   process, run the read-only empty preflight **before** migration:

   ```text
   node --env-file=<PRIVATE_SCHEMA_ENV> --conditions=react-server --import tsx scripts/demo-infra.ts --schema-preflight
   ```

   It verifies actual socket TLS/certificate/hostname, database/login/schema,
   role flags/membership/ownership and genuine emptiness. Any failure is STOP.
5. Separately authorize initialization, then use pinned **Prisma 7.10.1** to
   execute the five reviewed migrations and create authentic execution history:

   ```text
   node --env-file=<PRIVATE_SCHEMA_ENV> --conditions=react-server --import tsx scripts/demo-infra.ts --migrate --authorize=initialize-empty-commercehub-demo-v1
   node --env-file=<PRIVATE_SCHEMA_ENV> --conditions=react-server --import tsx scripts/demo-infra.ts --schema-check
   ```

   This uses `prisma.demo.config.ts`, never the unchanged production migration
   config. It allows only `migrate deploy --config prisma.demo.config.ts` in the
   authorized child. Never use reset/dev/db-push/resolve or insert fabricated
   `_prisma_migrations` records. [Prisma v7 deploy command](https://www.prisma.io/docs/cli/v7/migrate).
6. Review `.local/demo-infra/runtime-grants.sql`, then separately authorize:

   ```text
   node --env-file=<PRIVATE_SCHEMA_ENV> --conditions=react-server --import tsx scripts/demo-infra.ts --grants --authorize=grant-commercehub-demo-runtime-v1
   ```

   This changes grants only in the physically verified new database. Runtime
   cannot update/delete OrderItem snapshots, mutate migration history, operate
   on Account/Verification/CartMerge, own relations or inherit the schema owner.
   No automatic future-table privileges are granted.
7. Place the runtime profile on the dedicated backend host. Run:

   ```text
   node --env-file=<PRIVATE_SERVICE_ENV> --conditions=react-server --import tsx scripts/demo-infra.ts --runtime-preflight
   ```

   Require PASS for physical identity/TLS, exact five completed migration
   records/checksums, constraints/triggers/functions and exact minimum grants,
   including rejection of extra column privileges. This command is read-only.
8. Only after explicit database-test authorization, add
   `DEMO_INTEGRATION_CONFIRM=commercehub_demo` to a **private test profile**, then:

   ```text
   node --env-file=<PRIVATE_SERVICE_TEST_ENV> --conditions=react-server --import tsx --test src/lib/demo/demo.postgres.test.ts
   ```

   Require a real pass with **zero skipped tests**. This test writes only bounded
   new demo fixtures, uses a simulated provider, retains receipts/evidence and
   revokes its own sessions. It is not authentic Razorpay evidence. Preserve its
   state; no reset or replenishment is necessary.

## Hosting commands — also require authorization

Docker and Nginx CLIs are unavailable in the current environment. Images and Nginx
configuration have **not** been built/syntax-tested here. Perform these gates on
the authorized Linux host, pin the Node base image to an approved digest, and
retain resulting image digests. Docker contexts explicitly exclude developer
dotenv files, `.local`, `.git`, generated host clients and tests.

```sh
docker build -f services/demo/Dockerfile -t commercehub-demo-service:review .
docker build -f services/demo/ReviewFrontend.Dockerfile -t commercehub-demo-frontend:review .
```

The review frontend builds under the existing strict production policy with
synthetic configuration and database sockets blocked. It receives no runtime
secrets during build. OpenSSL/CA packages are explicit for the pinned Prisma v7
Debian image. [Prisma v7 container guidance](https://www.prisma.io/docs/guides/v7/deployment/docker).

After approving actual deployment, inject protected files at runtime only:

```sh
docker run -d --name commercehub-demo-service --network host --read-only --tmpfs /tmp:rw,nosuid,nodev,size=128m,mode=1777 --cap-drop=ALL --security-opt=no-new-privileges --memory=1g --pids-limit=128 --env-file /run/secrets/commercehub-demo-service.env commercehub-demo-service:review
docker run -d --name commercehub-demo-review --network host --read-only --tmpfs /tmp:rw,nosuid,nodev,size=128m,mode=1777 --cap-drop=ALL --security-opt=no-new-privileges --memory=1g --pids-limit=128 --env-file /run/secrets/commercehub-demo-review.env commercehub-demo-frontend:review
```

Linux host networking is intentional: both listeners remain **127.0.0.1**;
there are no `-p` public mappings. The review file contains only its three demo
server variables; the backend file holds its own independent credentials.
Remove migration-owner credentials from the running host/service environment.

Assign DNS and trusted certificates only after approval. Adapt the two Nginx
templates, include backend configuration as `10-commercehub-demo.conf` and review
as `20-commercehub-demo-review.conf` under `http {}`, run `nginx -t`, then reload
only this dedicated host. Keep headers/bodies/cookies/signatures out of logs.
Templates bound body sizes, connections and request rates, and do not retry
upstream mutations. Static review assets have a separate budget from API writes.
[Nginx request limits](https://nginx.org/en/docs/http/ngx_http_limit_req_module.html).

Then run the unauthenticated negative HTTPS checks against the **backend**, not
the storefront. No signed hop or session is created by this command:

```text
node --env-file=<PRIVATE_SERVICE_ENV> --conditions=react-server --import tsx scripts/demo-check-https.ts
```

## Preserve the legacy E2E receiver before any new capture

Read-only localhost checks found the retained app (3819), relay (3820) and tunnel
metrics (3821) still responding. No process was stopped or setting changed.

**Inference requiring an operator subscription audit:** if the same merchant's
Test Mode `payment.captured` subscription still targets the legacy receiver, a
new demo capture could also be delivered there. The old handler consumes a
persistent throttle before rejecting an unknown order, so that can write to the
retained database. Endpoint/secret separation alone does not prevent this fanout.
[Razorpay webhook subscriptions](https://github.com/razorpay/markdown-docs/blob/master/webhooks.md).

Before permitting new payments, either approve an independent Test merchant
scope, or separately authorize isolation of the old receiver/subscription so it
cannot reach the retained database. Preserve all old rows and files. Do not
disable or change production webhooks. No such isolation action occurred here.

## Authentic hosted E2E — after hosting/webhook/test authorization

1. Record exact backend/review origins and image digests. Require PostgreSQL PASS,
   TLS/negative HTTP PASS and the legacy delivery isolation gate above.
2. Configure one **Test Mode** `payment.captured` subscription to
   `https://<DEMO_SERVICE_HOST>/webhooks/razorpay` with its independent secret and
   Test auto-capture. Do not use the old tunnel, main `/api/payments/webhook` or a
   sample Dashboard event as proof of capture. Retain the Dashboard subscription
   identifier privately. Do not enter live keys anywhere.
3. Open the approved review `/demo`, start a fresh guest session and choose one
   lamp, **12901 paise INR**. Create the order and open Test Checkout, but **do
   not complete payment yet**. This creates the mapped provider order normally.
   Obtain the application order UUID privately from the owned order response.
4. On the backend host take the one-time read-only baseline:

   ```text
   node --env-file=<PRIVATE_SERVICE_ENV> --conditions=react-server --import tsx scripts/demo-hosted-evidence.ts --snapshot <ORDER_UUID>
   ```

   Require ELIGIBLE: unexpired PENDING_PAYMENT, matching created provider order,
   zero payments and baseline inventory 3. Baselines are create-only private
   artifacts. If stale/ambiguous, STOP and inspect; do not pay/recreate blindly.
5. For recovery testing, attach the helper to the operator-owned **main page**
   in that same browser/context. CDP is loopback-only, never a public debug port.
   Its private browser profile contains only origin and page CDP URL:

   ```text
   node --env-file=<PRIVATE_BROWSER_ENV> scripts/demo-hosted-browser.mjs --arm <ORDER_UUID> --authorize=hosted-demo-test-v1
   ```

   Copy only the private baseline artifact to the browser helper workspace when
   backend/browser machines differ. Arm within two minutes of the fresh
   baseline and at least a minute before order expiry. The helper changes no
   callback values and clicks no payment control. If the baseline ages out,
   preserve/archive it and inspect fresh eligibility before taking another
   baseline; never move the inventory baseline after a payment.
6. Complete the real hosted Test Checkout using an official supported Test card
   or mock Netbanking Success. Keep the Test ribbon visible. No real card, bank
   login or QR payment is required. If a human provider action is needed, stop
   automation at that action. The actual verification request is deliberately
   interrupted; the authentic webhook can settle the original order first.
7. Save the actual callback privately, then check recovery in the UI:

   ```text
   node --env-file=<PRIVATE_BROWSER_ENV> scripts/demo-hosted-browser.mjs --save --authorize=hosted-demo-test-v1
   node --env-file=<PRIVATE_BROWSER_ENV> scripts/demo-hosted-browser.mjs --resume --authorize=hosted-demo-test-v1
   ```

   Save refuses to overwrite evidence. Resume restores normal fetch, checks the
   same session, and resubmits only the actual saved provider callback through
   the authenticated BFF. It never signs one itself. Require server verification
   and recovery results PAID/ALREADY_SETTLED, plus owned PAID confirmation/history.
   To abort an unpaid run, `--disarm --authorize=hosted-demo-test-v1` restores
   normal browser behavior; inspect provider state before cancellation/retry.
8. Transfer the private callback artifact to the backend operator workspace,
   never to the storefront. Verify through real Test API reads and read-only SQL:

   ```text
   node --env-file=<PRIVATE_SERVICE_ENV> --conditions=react-server --import tsx scripts/demo-hosted-evidence.ts --verify
   ```

   Require captured=true/status=captured, matching amount/currency/mapping,
   actual Checkout signature, durable capture references and inventory **3 → 2**.
   This command intentionally reports PARTIALLY_VERIFIED until the remaining
   hosted delivery/replay/ownership evidence is correlated. It creates nothing.
9. Correlate the actual Dashboard delivery event/payment/order references with
   the saved callback and new database; retain event ID, delivery timestamp and
   receiver HTTP 200 privately. Request redelivery of **that same authentic
   event** twice after authorization. Both must acknowledge idempotently. Rerun
   the read-only verifier; stock must remain 2 with the same single paid order.
   Dashboard samples, local signatures and mocks are separate evidence.
10. In a second independent browser session create another demo guest identity.
    Using that session's CSRF token, request the first order's detail, recovery
    and verification via the real BFF. Require 404 and no other user's order in
    history. Verify its private inventory starts at 3; do not reset old stock.
11. Record separate results for capture, actual delivery, stock/settlement,
    replay, interrupted recovery and cross-customer HTTP checks. Only agreement
    across **this new hosted run** permits a hosted Test Mode milestone.

## Release decision and remaining approvals

Current **NO-GO**: no dedicated resources, physical PostgreSQL pass, container/
Nginx validation, actual hosted payment or authentic new delivery evidence exist.
The prior acceptance transaction and simulated UI tests do not fill these gaps.

Required approvals are separate and concrete: new project/host/DNS/TLS budget;
new database/roles; empty-schema migration and exact grants; service and review
frontend deployment; Test webhook/legacy receiver isolation; real hosted tests;
then main-site server configuration, origin/secret cutover and final publication.
Do not push commits or install production demo settings as part of preparation.

One explicit approval may cover multiple named setup/test steps when their
resource, budget and hostname scope is clear. The command authorization tokens
are execution guards, not a requirement for repetitive permission requests.
Authorization to provision a database does not imply permission to publish the
main site; publication needs explicit coverage and completed validation gates.

After those gates, publish only with separate approval and run the minimal
final-origin smoke on `https://commercehub-aman.vercel.app/demo`. Keep both normal
payment flags false, regular payment endpoints disabled, and existing production
users, inventory, migrations, grants and orders unchanged.

## Current validation and changed files

Focused run: **40 passed, 1 PostgreSQL test skipped**. It covers new owner/scope/
grant/history guards, demo authentication and payment rules. Schema-only Prisma
validation passed. TypeScript, full ESLint and the required guarded production
build all passed. The client-bundle scope audit found none of the three frontend
demo environment names or backend secret names in public JavaScript. Detailed
local output is retained under `.local/demo-infra/` and
`.local/production-final/`. No completed UI suite was repeated.

New preparation: `prisma.demo.config.ts`, `scripts/demo-infra.ts`,
`demo-check-https.ts`, `demo-hosted-evidence.ts`, `demo-hosted-browser.mjs`,
`src/lib/demo/infrastructure-policy.ts`, `schema-policy.ts`, `storefront-scope.ts`,
`infrastructure.test.ts`, `services/demo/*` and the schema environment template.
Updated wiring: `package.json`, `next.config.ts`, `src/lib/demo/config.ts`,
`database.ts`, `runtime-policy.ts`, the shared schema checker (original fixture
defaults preserved), service template and documentation. No migration SQL,
payment settlement rule or completed UI implementation was changed in this batch.
