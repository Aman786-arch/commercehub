# Dedicated demo backend on Railway

The completed staging audit is retained: baseline `demo-railway` / `3912608`, fourteen
pending backend-only changes, and seven pending secret names. Sealing is not established
by the pending API response. For manual sealing confirmation, the separately prepared
review frontend, and the exact future origin correction, use
[Railway isolated review preparation](demo-railway-review.md). No changes were applied.

Preparation only: no deployment, database changes, payment or Vercel configuration changes
were performed. The operator reports the dedicated Neon migrations, schema and restricted
runtime grants PASS. Hosted/container verification remains outstanding.

Offline validation: 15/15 focused HTTP/authentication/payment-simulation/isolation tests
passed; TypeScript (`tsc --noEmit --incremental false`) and focused ESLint passed.
Docker is unavailable locally, so no image build or hosted health check was performed.
No database or provider connection was made for this preparation.

## Build, deploy and networking settings

| Railway setting | Value |
| --- | --- |
| Source | Connected repository, explicitly approved backend branch/commit |
| Root Directory | `/` (repository root; do not use `services/demo`) |
| Builder | Dockerfile, selected by `RAILWAY_DOCKERFILE_PATH=services/demo/Dockerfile` |
| Custom Build Command | Empty; use Dockerfile instructions |
| Custom Start Command | Empty; use Docker CMD below |
| Pre-deploy Command | Empty; no migrations, grants or seeding |
| Healthcheck Path | `/healthz` |
| Healthcheck Timeout | `300` seconds |
| Replicas | `1` initially |
| Restart policy | On Failure; maximum `3` retries |
| Serverless/sleep | Disabled for predictable checkout/webhook availability |
| Public Networking | Railway HTTPS domain, target port `8080`; no TCP proxy |
| Volumes | None |

The image uses Node 22, runs as the unprivileged `node` user and executes:

```text
node --conditions=react-server --import tsx scripts/demo-service.ts
```

Do not use the repository's generic `npm start` or `npm run build`: those are
the Next storefront. The Dockerfile installs locked dependencies and generates Prisma
without database credentials. It never migrates. Its allowlisted Docker build context
excludes dotenv files, `.local`, Git metadata and test fixtures. No secret build arguments.

## Service-scoped variables

Add only to this dedicated Railway backend service, never project-wide/shared variables
or Vercel. Enter private values through Railway's secret UI, not shell arguments/logs.

```dotenv
RAILWAY_DOCKERFILE_PATH=services/demo/Dockerfile
NODE_ENV=production
PORT=8080
DEMO_BIND_HOST=0.0.0.0
COMMERCEHUB_PAYMENTS_ENABLED=false
NEXT_PUBLIC_COMMERCEHUB_PAYMENTS_ENABLED=false
DEMO_SERVICE_RUNTIME=isolated-demo-v1
```

For isolated review, add `DEMO_STOREFRONT_ORIGIN` only after the separate review frontend's
actual HTTPS domain is assigned and approved. It must equal that review origin. The
currently configured public-storefront origin is a proposed correction, not a review-ready
setting. Do not change it until separately authorized; preserve `DEMO_SERVICE_ORIGIN`.

Also supply these private/exact deployment values (placeholders are not valid configuration):

| Variable | Required value |
| --- | --- |
| `DEMO_SERVICE_ORIGIN` | Exact `https://<assigned Railway public hostname>`, no trailing slash/path |
| `DEMO_DATABASE_HOST` | Dedicated demo's pinned **direct** Neon hostname, not a pooler |
| `DEMO_DATABASE_URL` | `postgresql://commercehub_demo_runtime:<URL-encoded password>@<same host>/commercehub_demo?sslmode=verify-full` |
| `DEMO_SERVICE_SHARED_SECRET` | Independent random secret, at least 48 characters |
| `DEMO_SESSION_SECRET` | Different independent random secret, at least 48 characters |
| `DEMO_RAZORPAY_KEY_ID` | Actual Test Mode key beginning `rzp_test_` |
| `DEMO_RAZORPAY_KEY_SECRET` | Matching Test API secret |
| `DEMO_RAZORPAY_WEBHOOK_SECRET` | Separate webhook signing secret, at least 32 characters |

Never install schema-owner credentials, `DEMO_SCHEMA_*`, `DATABASE_URL`, `DIRECT_URL`,
`PG*`, `RAZORPAY_*`, `COMMERCEHUB_TEST_*`, `COMMERCEHUB_SCHEMA_*`, `VERCEL` or public-prefixed
demo/provider secrets. Do not attach a Railway PostgreSQL add-on or reference production
environment groups. No production or payment-test database connection is needed.

The listener honors `PORT` (1024–65535), with default loopback `127.0.0.1:3830` for
the older Nginx topology. Railway explicitly selects `0.0.0.0:8080` behind its TLS ingress.
Startup rejects missing/invalid secrets, live keys, owner credentials, wrong database,
TLS overrides and mixed environments **before listening**. Existing physical connection
checks verify TLS identity, restricted role, authentic migration history, schema and grants.
`GET /healthz` then returns only `{"status":"ok"}` with `Cache-Control: no-store`, without
authentication or database/configuration details. This is startup readiness/liveness,
not continuous database monitoring. All application routes retain signed-hop/session
authentication; the Razorpay webhook retains signature/replay/exactly-once rules.

## Publication gates

The backend baseline is published on `demo-railway` at `3912608`. The new Railway review
adapter/settings are local preparation and need a separately approved commit and push
before that frontend can deploy from GitHub. **Do not push or deploy without separate approval.** A push can trigger Railway
and Vercel automatically. Prepare an approved backend branch outside Vercel's production
branch, and ensure its preview deployments/auto-deploy triggers cannot change the existing
storefront before publishing. No external settings were changed in this preparation.

After separately authorized deployment, require healthy startup and an HTTPS health smoke,
then separately authorize Test Mode webhook configuration and hosted E2E. Intended webhook:
`https://<assigned Railway public hostname>/webhooks/razorpay`. A backend health response
does not establish payment success. Frontend integration remains a separate approved step:
only its server-side `DEMO_BACKEND_ORIGIN`, `DEMO_STOREFRONT_ORIGIN` and
`DEMO_SERVICE_SHARED_SECRET` belong there; leave existing Vercel settings unchanged now.

References: [Railway Dockerfiles](https://docs.railway.com/builds/dockerfiles),
[healthchecks](https://docs.railway.com/deployments/healthchecks),
[listener/target port](https://docs.railway.com/networking/troubleshooting/application-failed-to-respond).
