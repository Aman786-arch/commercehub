# Public Vercel portfolio deployment

This release is a public **portfolio**, with purchases, new orders, sellable
inventory, gateway calls and payments disabled independently of feature flags.
Accounts and existing order history remain functional. INR amounts are integer
paise; historical USD snapshots remain untouched.

## Current rollout status — resume here

The operator reports that the independent `commercehub_production` database,
restricted schema-owner/runtime roles, ownership transfer, all five migrations,
schema preflight, approved INR zero-stock catalog and runtime grants are complete.
An actual runtime PostgreSQL connection, schema usage, blocked schema creation and
product reads have passed. **Do not repeat provisioning, initialization, catalog
application or grants.** The database-preparation section below is reference for
new infrastructure, not instructions to rerun on this initialized target.

The operator now confirms application `--check-config`, real production runtime
preflight, authentication, SMTP configuration and all five migration fingerprints
have **passed**. Do not repeat Neon operations or the completed preflights for this
environment-variable task. The confirmed
canonical origin is **`https://commercehub-aman.vercel.app`**, and the existing
Vercel project is **`commercehub`**. Local `.vercel/project.json` linkage was verified;
do not create another project or relink it. Use this exact `BETTER_AUTH_URL` in the
runtime operator shell and Vercel Production, with the existing independent auth
secret. No synthetic origin or newly generated replacement secret is required.

The repository remains on branch `master`, with no configured Git remote. Review
and commit the complete finished application and five migrations
before a Git deployment; the current HEAD alone does not contain the finished
working tree. Do not stage private dotenv files or `.local` artifacts. No Git remote,
commit/push, domain change, existing-Secret replacement or deployment was performed.
Only missing Production variables were added, and the explicitly authorized Node
version alignment was applied to the existing project.

### Current Vercel environment reconciliation

Read-only authenticated inspection verified account `aman786-arch`, team
`mohd-amans-projects-b8eceb3d`, and the linked `commercehub` project by exact project
and team IDs. The duplicate-name error is real: `COMMERCEHUB_PAYMENTS_ENABLED`
already exists as a Production-only **Secret**, with no branch override. The API
also found `COMMERCEHUB_CATALOG_APPROVAL`, `BETTER_AUTH_URL` and `EMAIL_TRANSPORT`
in that same scope/type. There is no shared-variable collision, project/team
mismatch or literal `undefined` branch in the inspected records.

The dashboard's exact client-side filter state is not observable from the CLI.
Open the linked team's project directly and include **Secret** variables (clear
Config-only/type/search filters and select Production):
[CommerceHub environment settings](https://vercel.com/mohd-amans-projects-b8eceb3d/commercehub/settings/environment-variables).
Do not recreate or delete the existing variable to resolve a display/filter issue.
Vercel Secret values cannot be retrieved after saving, even with authenticated
API access; the four existing values and types were preserved, not overwritten
or falsely reported as compared. See [Vercel's Config/Secret behavior](https://vercel.com/changelog/environment-variables-now-use-config-and-secret-types).

The missing-only reconciler verified identity and added six absent keys to
Production only: `NEXT_PUBLIC_COMMERCEHUB_PAYMENTS_ENABLED`, `EMAIL_FROM`,
`SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`. Only approved SMTP fields
were loaded from `.env.local`, with production SMTP format/TLS validation and no
email send. The public payment flag is Config `false`; private SMTP fields are
Secrets. No Preview/Development settings, existing records, database permissions
or deployment were changed.

At that checkpoint **10 of 13 keys were present**. The runtime URL, independently
reviewed hostname pin and existing Better Auth secret were unavailable in Codex's
process, so none was invented or copied from developer dotenv data. In the original
credential-bearing shell, finish only the remaining absent keys:

```powershell
node --import tsx scripts/vercel-production-env.ts --inspect
node --import tsx scripts/vercel-production-env.ts --apply-missing
node --import tsx scripts/vercel-production-env.ts --inspect
```

**That remaining setup is now complete.** The operator ran `--apply-missing` in
the original shell and reported `projectIdentityVerified: true`,
`allRequiredProductionKeysPresent: true`, `sourceIssues: {}` and `deployed: false`.
Independent API metadata verification confirmed all 13 required keys, Production
only, no branch/custom-environment overrides, no duplicate Production keys, and
the original four variable IDs preserved. Do not rerun create commands to repair
dashboard visibility; use the read-only inspection mode if needed.

The helper uses the existing authenticated CLI and `.vercel/project.json`. It
never exports a credential file or puts private values in command arguments/logs;
the authenticated API receives private JSON through stdin. It has no overwrite,
upsert, PATCH or delete mode. Every create is explicitly `target: ['production']`
with no branch/custom-environment scope and `upsert=false`. Concurrent creations
are refreshed and preserved. Existing Secrets remain unreadable and preserved;
mixed/ambiguous scopes require review. Missing runtime credentials are read only
from the current operator environment; target/role/TLS/query-option policy and
the existing auth secret are validated offline before upload. No new auth secret
is generated. Presence of all 13 keys does not constitute decrypted comparison of
existing Secrets or a deployment smoke test.

The remote dashboard Node version was explicitly aligned from 26.x to **22.x**
at the operator's request and read back successfully. The source also pins
`engines.node=22.x`. Next.js preset, root directory and default output were confirmed.
No other project setting, domain, linkage or Git remote was changed.

### Preserved Secret verification and release safeguards

Private boolean checks confirmed the readable public payment flag is exactly
`false`, SMTP host matches the approved Gmail host and SMTP port is approved. The
existing server payment flag and canonical-origin entry are Secrets and remain
unreadable, so their actual remote values were **not** claimed as compared. They
were preserved without replacement. All private SMTP entries are stored as Secrets.

The existing Vercel build policy already rejects either payment flag unless its
value is exactly `false`. The build configuration now additionally requires the
normalized auth origin to equal `https://commercehub-aman.vercel.app`. This
fail-closed check runs when the actual protected values are consumed by a future
authorized Vercel build; it does not read them back now or bypass Secret protection.
Focused offline tests prove correct settings pass and either enabled flag, a
wrong canonical origin or a Preview build fails without printing Secret values.
If the real future build rejects a protected value, stop and obtain approval for
the specific existing-Secret correction. Do not overwrite it speculatively.

### Git publication review and remaining authorization

A targeted local review covered **210 Git-visible publication candidates** and
the **three reachable commits**, comparing private local dotenv values and common
token/private-key shapes without printing matches. No unresolved findings remained.
The apparent database credential in `docs/neon-checkout-test-setup.md` is an
uppercase password/host template, reviewed in both working-tree and historical
references. This is a targeted review, not a guarantee of detecting every unknown
historical credential. No history was rewritten.

Private dotenv files, `.vercel`, `.local`, generated Prisma output and caches remain
ignored. Duplicate ignore rules appended by Vercel were removed so the existing
public `.env.example` exception works; private dotenv exclusions remain active.
Reviewable local artifacts (not for publication) are:

- `.local/publication-review/manifest.txt`: exact candidate paths.
- `.local/publication-review/results.json`: redacted scan results and limitations.

The index is unchanged and empty of staged changes; no commit or push was made.
The GitHub destination/remote is still unconfigured. After reviewing and authorizing
publication of this source snapshot, staging can use the literal path manifest:

```powershell
git --literal-pathspecs add --pathspec-from-file=.local/publication-review/manifest.txt
git diff --cached --check
git diff --cached --stat
```

Do not run commit/push or deployment automatically. Remaining authorizations are:
the intended GitHub repository/remote and publication (commit/push), the first
Vercel Production deployment/build and live smoke tests, and any specific existing
Secret replacement only if a validation failure actually requires it. No further
Neon migration, provisioning, grants or completed runtime preflight is needed.

Latest focused validation: **seven offline configuration/reconciler tests passed**,
TypeScript and targeted ESLint passed, and `git diff --check` passed. The UI,
favicon, backend, migrations and zero-stock catalog remain preserved. No build or
browser QA was repeated; the new build guard was tested by loading configuration
with synthetic values and no database/SMTP connection.

Changes across this environment/preparation batch: this guide,
`scripts/vercel-production-env.ts`, `scripts/vercel-production-env.test.ts`,
`scripts/production-config.test.mjs`, `src/lib/deployment-policy.ts`,
`next.config.ts` and `.gitignore`. Existing production checks were retained and
the exact canonical-origin build check was added; no validation was weakened.

The following diagnostic/URL-repair sections record the earlier resolved blocker;
they are reference material, not instructions to rerun provisioning or preflight.

Use this local helper to inspect the intended production configuration without
connecting, sending email or printing values:

```powershell
node --import tsx scripts/production-runtime-check.ts --inspect
```

It reads only the six SMTP/email keys listed below from `.env.local`, with operator
environment values taking precedence. Runtime `DATABASE_URL`, the independent
hostname pin, `BETTER_AUTH_SECRET` and confirmed `BETTER_AUTH_URL` must come from
the current operator shell/secret manager; none falls back to developer dotenv
values. The helper constructs an isolated Production environment, excluding
schema-owner/test/gateway credentials, `PG*`, proxy overrides and `NODE_OPTIONS`.
It defaults only the already-approved portfolio catalog version and false payment
flags; explicit invalid operator values are still rejected by existing policy.
It writes no environment export file and never uploads credentials to Vercel.

Local offline inspection confirmed SMTP configuration validation and the five
migration fingerprints. The runtime URL, pinned hostname and existing auth secret
are not available in Codex's process environment. This does not invalidate credentials
already generated in another operator shell. Run the helper from that original
shell; environment changes are not retroactively inherited by other processes.
SMTP validation confirms format/TLS configuration, not Gmail authentication or
delivery. No email was sent and no database connection was made by inspection.

### Diagnose the exact rejected runtime rule

The operator's updated diagnostic identified the actual rejected rule as
**`database URL options`**, with `missing: []` and auth, SMTP and migration checks
passing. This establishes an unapproved query key or duplicate allowed query key
in the runtime URL. Earlier hostname, runtime role, database and verify-full checks
passed before the policy reached this rule. This was a configuration rejection
before connection, not a failed Neon connection. No credential values are needed
to resolve it and the URL-option allowlist must remain strict.

Run `--inspect` in the original credential-bearing shell **before** correcting
its settings if you need the exact cause of the earlier failure. The helper now
emits `failedChecks.production_environment_and_runtime_target`, a fixed policy
rule name, rather than swallowing the exception. It never serializes exception
messages, stack traces, causes, connection strings or provider responses.
`missing: []` means values are present, not valid. `databaseConnected: false`
describes the inspection stage; it is not evidence of a failed Neon connection.

| Failed rule name | Operator correction (keep all private values off logs/chat) |
| --- | --- |
| `database URL` / `database URL encoding` | Reload the existing runtime URL securely; check URL structure and percent-encoded credentials, with no surrounding quotes/whitespace. |
| `database role` | Use `commercehub_app_runtime`, never schema-owner/admin credentials. |
| `database identity` | Use `commercehub_production`, never a development/test database. |
| `pinned direct Neon hostname` | Pin the already-approved direct Neon hostname only: no URL, port, path or pooler. |
| `isolated endpoint forbidden` | Use the already-provisioned independent production endpoint; never repoint the pin to the known test endpoint. |
| `database hostname` | Runtime URL and separately reviewed direct hostname pin must agree. |
| `database protocol/port` | PostgreSQL URL, port 5432 or omitted, no fragment. |
| `private database credential` | Reload the existing percent-encoded runtime credential; do not replace it with a placeholder. |
| `verified TLS` | Use exactly `sslmode=verify-full`; keep certificate verification enabled. |
| `database URL options` | Only `sslmode`, `channel_binding`, `connect_timeout` are allowed, each once. Correct duplicate/unreviewed options privately; do not loosen the allowlist. |
| `both payment flags must be false` | Set both to literal lowercase strings `false`, not PowerShell boolean string `False`. |
| `reviewed INR portfolio catalog approval` | Set `inr-portfolio-v1`, the already-approved display catalog. |

`excludedOperatorVariables` lists only names of ambient schema/test/PG/Prisma
alternative/gateway/proxy/TLS settings removed from the isolated child environment.
Their presence in the original shell does not make them the cause of this helper's
failure. The helper forces `NODE_ENV=production`, `VERCEL=1`, `VERCEL_ENV=production`;
those source-shell values also cannot explain this helper's reported target failure.
Direct invocation of `production-readiness.ts` still validates its full supplied
environment and rejects prohibited variables. Production validation conditions
are unchanged; only the safe error classification/reporting was added.

### Repair the confirmed URL-options blocker without exporting credentials

In the original credential-bearing PowerShell window, run the dry run first:

```powershell
& .\scripts\repair-runtime-url-options.ps1
```

It prints counts of unapproved options and names of duplicate **approved** options,
never query values, unapproved names, the connection string or credentials. Review
that summary, then explicitly apply to this process's `DATABASE_URL` only:

```powershell
& .\scripts\repair-runtime-url-options.ps1 -Apply
```

The repair preserves the original scheme, hostname, port, database and encoded
credentials byte for byte. It removes query keys outside the existing three-key
allowlist and collapses duplicates. The first existing TLS mode must already be
`verify-full`; the repaired URL contains one `sslmode=verify-full`. Conflicting
`channel_binding` or `connect_timeout` duplicates stop without any change, requiring
private review. Identical duplicates retain their value. The script requires the
runtime role/database and exact existing hostname pin, makes no database connection,
writes no files and never changes `BETTER_AUTH_SECRET`. It does not persist changes
across separate PowerShell processes: invoke it inside the original window, then
run readiness checks from that same window. Copy the corrected runtime URL to
Vercel only through the private Production configuration workflow, never logs/chat.

### Minimal runtime setup in the original credential-bearing shell

This corrects only known public settings and removes unused operator overrides.
It never prints or changes the runtime URL, independently reviewed pin, SMTP
credentials or generated Better Auth secret. It loads no developer database/auth
values from `.env.local`. If the three existing private/pinned variables are absent,
stop and use the original shell or approved secret manager; do not generate substitutes.

```powershell
foreach ($key in @('DATABASE_URL','COMMERCEHUB_PRODUCTION_DATABASE_HOST','BETTER_AUTH_SECRET')) {
  if (-not [Environment]::GetEnvironmentVariable($key, 'Process')) {
    throw "Missing existing operator setting: $key. Use the original credential-bearing shell."
  }
}
$env:NODE_ENV = 'production'
$env:BETTER_AUTH_URL = 'https://commercehub-aman.vercel.app'
$env:COMMERCEHUB_CATALOG_APPROVAL = 'inr-portfolio-v1'
$env:COMMERCEHUB_PAYMENTS_ENABLED = 'false'
$env:NEXT_PUBLIC_COMMERCEHUB_PAYMENTS_ENABLED = 'false'
Get-ChildItem Env: | Where-Object {
  $_.Name -match '^(PG|COMMERCEHUB_SCHEMA_|COMMERCEHUB_TEST_|(NEXT_PUBLIC_)?RAZORPAY_)|^(DIRECT_URL|PRISMA_DATABASE_URL|AUTH_TRUSTED_IP_HEADER|NODE_OPTIONS|NODE_TLS_REJECT_UNAUTHORIZED)$'
} | ForEach-Object { Remove-Item -LiteralPath ('Env:' + $_.Name) }

node --import tsx scripts/production-runtime-check.ts --inspect
if ($LASTEXITCODE -ne 0) { throw 'Stop: fix only the reported failedChecks rule; do not connect or provision.' }
node --import tsx scripts/production-runtime-check.ts --check-config
if ($LASTEXITCODE -ne 0) { throw 'Stop: production configuration did not pass.' }
# Existing production runtime DB only; no migrations, grants, catalog writes or fixtures.
node --import tsx scripts/production-runtime-check.ts --preflight-runtime
if ($LASTEXITCODE -ne 0) { throw 'Stop: the real runtime guard did not complete successfully.' }
```

These modes invoke the existing authoritative readiness CLI in the isolated
environment. Both fail before connection when required configuration is missing.
Runtime preflight checks verified TLS/physical identity, role restrictions,
table privileges, blocked new-order/catalog/inventory/payment writes, exact INR
prices and zero persisted inventory. It performs no fixture writes or provisioning.

The existing build contract is ready: Next.js preset, Node **22.x**, repository
root, install **`npm ci`**, build **`npm run build`**, default output directory.
`postinstall` and build generate Prisma Client only; no migration/seed hook runs.
No `vercel.json` override is necessary for these settings. Configure only the
Production variables in the checklist below; do not import all of `.env.local`.

Read-only remote inspection of the linked `commercehub` project confirmed the
Next.js preset, root `.`, Next.js default output and detected build-command
selection. The dashboard Node version is now **22.x**, aligned with the repository's
exact `engines.node = "22.x"`. The package engine also controls the version according to
[Vercel's Node version rules](https://vercel.com/docs/functions/runtimes/node-js/node-js-versions).
The install command is
currently auto-detected; choose `npm ci` for the reviewed lockfile workflow and
explicit `npm run build` when setting overrides. Only the requested Node setting
was changed. No Git repository is
connected, so choose the reviewed CLI source path or connect Git separately.

The earlier empty Production listing has been superseded: **all 13 required keys
are now configured, Production-only**, as confirmed by API metadata and the operator.
Use the confirmed origin and preserve the existing auth secret. Do not copy all
developer dotenv values, upload schema-owner/test/gateway credentials, or print
values while transferring them. Inspect names/scopes read-only with:

```powershell
vercel project inspect commercehub
vercel env ls --environment production
```

The operator confirms the real runtime preflight passed and Production settings
are present. The separately authorized deployment and smoke tests remain.
Preview builds remain rejected by `assertVercelEnvironment`, and the public payment
flag is compiled false. After both live application checks pass, a separately
authorized Production deployment and smoke tests remain necessary. Preserve the
completed luxury UI and previous build/browser QA; operator-only changes do not
require rerunning full browser QA or the production build.

This diagnostics continuation changed this guide, `scripts/production-runtime-check.ts`,
`scripts/production-runtime-check.test.ts`, `src/lib/deployment-policy.ts`,
`scripts/repair-runtime-url-options.ps1` and `scripts/repair-runtime-url-options.test.mjs`.
**47 focused offline tests passed**, along with TypeScript and warning-free ESLint.
Tests reproduce the supplied `missing: []` / target-BLOCKED pattern with exact,
redacted rule names while auth/SMTP remain PASS. They preserve rejection of unsafe
targets, roles, TLS, URL options, flags and approval values. SMTP configuration and
all five migration fingerprints passed local inspection. No PostgreSQL or SMTP
connection, permissions change, provisioning, secret regeneration, remote setting
update or deployment was performed. Three additional isolated PowerShell repair
tests passed, covering dry-run immutability, credential/target/auth-secret
preservation and rejection of conflicting settings. Previous application tests,
luxury/browser QA and clean build results remain preserved. The original shell's
rejected URL-options rule was confirmed and subsequently repaired. The operator
now confirms the real runtime guard passed; it was not repeated in this task.

## Runtime contract

- Node **22.x**, Next.js preset, repository root, install `npm ci`, build
  `npm run build`. The build generates Prisma Client and runs Next.js; it never
  migrates or seeds a database. Database reads stay behind request-time rendering.
- Separate direct Neon endpoint and database **commercehub_production**. The
  runtime role is exactly **commercehub_app_runtime**. It must not own the database,
  schema or relations, have CREATE/admin privileges or inherit the schema-owner
  role. The known isolated demo endpoint, commercehub_test/dev and demo role are
  refused. A production pin is mandatory, not inferred from the URL.
- `verify-full` TLS, verified certificate/hostname/SNI and actual database,
  current/session role, search path and schema are checked in pg's **awaited
  onConnect hook on every physical connection**, before Prisma may use it.
  The locked pg release supports this hook; older unsupported releases fail closed.
  The per-instance pool has at most five connections. Size Neon capacity and Vercel
  concurrency together before launch; this is not a global five-connection limit.
- All Vercel environments enforce this policy. Preview builds deliberately fail
  until separate preview infrastructure and origins receive their own review.
  Never share production secrets/database with preview deployments.
- `NEXT_PUBLIC_COMMERCEHUB_PAYMENTS_ENABLED` is compiled as `false`; both configured
  flags must also be exactly `false`. Server routes and every Razorpay HTTP adapter
  are independently blocked in production/Vercel. No Razorpay credentials or
  webhook subscription should be installed for this portfolio. Webhook POSTs
  return 503 without accessing the database/provider; do not deliver real events
  here. Historical USD recovery code remains available for the separate test setup,
  but provider recovery is intentionally disabled on the public portfolio.
- Only the exact INR SKU/price/compare-at pairs in `src/lib/portfolio-catalog.ts`
  are displayed. The approval version is `inr-portfolio-v1`; review that manifest
  before setting the approval variable. Unknown/changed prices are hidden, never
  relabeled or converted. Every public catalog/cart reports zero available stock,
  even if synthetic quantities were copied accidentally. New checkout is rejected
  by the service. The production runtime receives no catalog, inventory or payment
  write privileges. This approval is for display, not sales or real stock.

## Vercel environment variables

Set these in **Production only**, with no secret values committed to Git:

| Name | Requirement |
| --- | --- |
| `DATABASE_URL` | Private runtime-role URL, exact direct production host, `/commercehub_production?sslmode=verify-full`; credentials percent-encoded |
| `COMMERCEHUB_PRODUCTION_DATABASE_HOST` | Exact reviewed direct Neon hostname, no port or URL, no pooler |
| `COMMERCEHUB_CATALOG_APPROVAL` | `inr-portfolio-v1`, only after reviewing the INR manifest |
| `COMMERCEHUB_PAYMENTS_ENABLED` | `false` |
| `NEXT_PUBLIC_COMMERCEHUB_PAYMENTS_ENABLED` | `false` |
| `BETTER_AUTH_SECRET` | Independently generated random secret, at least 32 characters |
| `BETTER_AUTH_URL` | Exact canonical HTTPS origin, no path/query, public host, standard HTTPS port |
| `EMAIL_TRANSPORT` | `smtp` |
| `EMAIL_FROM` | Verified bare sender email |
| `SMTP_HOST` | Approved SMTP host |
| `SMTP_PORT` | `587` with required STARTTLS, or `465` with implicit TLS |
| `SMTP_USER` | Private SMTP account |
| `SMTP_PASSWORD` | Private SMTP credential/app password |

Do **not** install `COMMERCEHUB_SCHEMA_DATABASE_URL`, `COMMERCEHUB_SCHEMA_PREPARATION`,
`COMMERCEHUB_TEST_*`, `DIRECT_URL`, `PRISMA_DATABASE_URL`, `PG*`, `RAZORPAY_*`,
`NEXT_PUBLIC_RAZORPAY_*`, `NODE_TLS_REJECT_UNAUTHORIZED=0` or application-wide
`NODE_OPTIONS=--conditions=react-server`. Schema-owner credentials stay with the
local/restricted operator. `AUTH_TRUSTED_IP_HEADER` stays unset: the portfolio uses
the conservative shared network throttle instead of trusting an unreviewed proxy
header. No secret is `NEXT_PUBLIC_`.

Authentication trusts only `BETTER_AUTH_URL`; sibling domains and automatic preview
aliases are not added. Choose the canonical origin before signup tests. Cookies
are host-only, HttpOnly, Secure, SameSite=Lax, path `/`, with a `__Secure-` session
cookie name and database session checks. Changing the canonical host requires a
new sign-in on that host. SMTP file delivery is prohibited in production. Build
configuration validates URL/secret/SMTP settings without sending email. Verify
sender/domain delivery separately with an authorized test account after deployment.

`.gitignore` excludes private environment/local files from Git. `.vercelignore`
also excludes local secrets, mail/artifacts, test/operator scripts and development
seed entry points from CLI uploads. Runtime guards remain authoritative regardless
of how source is uploaded. Never upload a working folder containing secrets with
ignore rules disabled.

## Production database preparation — future operator procedure

Use a NEW independent Neon project/endpoint, never a clone containing synthetic
commerce data. Have an authorized Neon administrator create `commercehub_production`
and two independent LOGIN roles with no SUPERUSER, CREATEDB, CREATEROLE,
REPLICATION or BYPASSRLS attributes:

1. `commercehub_schema_owner`: the administrator must assign ownership of the new
   `commercehub_production` database to this restricted role. It owns the new schema
   objects and `public` (directly, or through PostgreSQL's `pg_database_owner`).
   This gives it the CONNECT/CREATE and grant authority needed by initialization
   and `runtime-grants.sql`; merely granting CREATE without ownership is insufficient.
2. `commercehub_app_runtime`: CONNECT and public USAGE plus the reviewed grants
   below; no ownership or membership of the schema owner/admin roles.

No role password or admin URL belongs in Vercel build settings. Pin the reviewed
direct host in `COMMERCEHUB_PRODUCTION_DATABASE_HOST`. Use a clean operator shell
and checkout without `.env.local`. Supply private secrets through your existing
secret-management process; never paste credentials into terminal commands/logs.
Require both roles to have no membership in Neon administrative roles and require
the runtime role to have no membership in the schema-owner role. Confirm that the
project ID and direct endpoint are independent of demo/test in the Neon console;
a hostname pin and SQL identity cannot prove project provenance by themselves.
Use the direct endpoint, port 5432, PostgreSQL public schema and verified client TLS.
Reserve the new database for one operator during preparation; do not run parallel
DDL/catalog writers. Keep schema-owner credentials outside Vercel permanently.

Offline preparation (safe, generates files only; refuses to overwrite old plans):

```powershell
node --import tsx scripts/production-readiness.ts --plan
```

If these files already exist, review and reuse them; `--plan` intentionally refuses
to overwrite them. The apply commands also compare them with the current generators
(UUIDs may differ) and reject changed prices, nonzero stock or broadened grants.
Verify the five migration fingerprints offline at any time:

```powershell
node --input-type=module -e "import { reviewedTestMigrations } from './scripts/checkout-test-config.mjs'; console.log('PASS:', (await reviewedTestMigrations()).length, 'reviewed migration fingerprints');"
```

Review `.local/production-review/catalog.sql` and `runtime-grants.sql`. The catalog
plan contains eight explicit INR products and zero stock, with an empty-catalog
guard. It has no update/delete/upsert or FX behavior and cannot adopt existing USD
records. The grants plan allows auth/cart/address writes and order cancellation,
but no new-order insertion or catalog/inventory/payment writes. Neither plan runs
automatically. Plan UUIDs are generated locally; applying a plan again must fail
the empty-catalog guard, not add duplicates.

In the clean operator shell, set `NODE_ENV=production`, the reviewed hostname and
private **COMMERCEHUB_SCHEMA_DATABASE_URL** for `commercehub_schema_owner` with
`sslmode=verify-full`; leave `DATABASE_URL` unset. Keep both payment flags false.
Run this **read-only** empty-target check:

```powershell
node --import tsx scripts/production-readiness.ts --preflight-empty
```

Before connecting, explicitly set these nonsecret operator settings; inject the
private schema-owner URL separately through your secret manager. Leave Vercel,
alternate database URLs, `PG*`, test variables, Razorpay credentials and `NODE_OPTIONS`
unset. No readiness command loads application `.env` files.

```powershell
$env:NODE_ENV = "production"
$env:COMMERCEHUB_PAYMENTS_ENABLED = "false"
$env:NEXT_PUBLIC_COMMERCEHUB_PAYMENTS_ENABLED = "false"
$env:COMMERCEHUB_CATALOG_APPROVAL = "inr-portfolio-v1"
```

It must confirm verified TLS, exact database/roles/schema and the absence of user
relations, functions, enums/domains and migration history. Existing objects are
a blocker: stop, do not reset, truncate, baseline, mark migrations applied or
rewrite reviewed SQL/fingerprints.

Only after that result and final operator approval, the future initialization is:

```powershell
$env:COMMERCEHUB_SCHEMA_PREPARATION = "empty-production-v1"
node --import tsx scripts/production-readiness.ts --initialize "--confirm-host=$env:COMMERCEHUB_PRODUCTION_DATABASE_HOST"
```

**This is a mutating future command; it was not executed here.** Production Prisma
configuration permits only this explicit migrate-deploy preparation path outside
Vercel. It uses the schema-owner URL; it never substitutes the runtime URL, reads
development env files, runs dev migrations or resets. Prisma applies the five
unchanged SQL files and records their real execution normally. That is new genuine
migration history, not fabricated/baselined history. No shadow database is used.
If this operation is interrupted or the target is nonempty, stop for inspection;
do not attempt automatic repair. The isolated direct-SQL test database and its
absent history remain unchanged.

The wrapper rechecks the fingerprints, verified physical TLS/identity, schema-owner
ownership and completely empty target before invoking the installed Prisma 7
`migrate deploy`. Prisma opens its own verify-full connection to the pinned URL;
the wrapper then verifies genuine five-row history and the complete schema. It
suppresses private child-process output. A failure can leave partial migration
state: stop and inspect it with the authorized operator, never rerun automatically.

Then run the **read-only** complete schema/migration check:

```powershell
node --import tsx scripts/production-readiness.ts --preflight-schema
```

This requires genuine Prisma execution history, then reuses the fingerprint-verified
schema manifest and validates all five history rows plus tables, columns, constraints, indexes, enums,
functions and triggers. It does not create or fix history. The original SQL default
currency remains unchanged; catalog inserts explicitly specify INR and paise.

After separate authorization, apply the reviewed plans using these explicit
**mutating** commands. First review each SQL file and record its SHA-256. Computing
the hash is offline; passing it to an apply command is approval of those exact bytes.
Keep the schema-owner environment and preparation switch above for both operations.

```powershell
$catalogHash = (Get-FileHash -Algorithm SHA256 -LiteralPath .local/production-review/catalog.sql).Hash.ToLowerInvariant()
$grantsHash = (Get-FileHash -Algorithm SHA256 -LiteralPath .local/production-review/runtime-grants.sql).Hash.ToLowerInvariant()
```

Run each command individually and inspect its PASS result before the next operation:

```powershell
node --import tsx scripts/production-readiness.ts --apply-catalog "--sha256=$catalogHash"
node --import tsx scripts/production-readiness.ts --apply-grants "--sha256=$grantsHash"
```

Each checks current migration fingerprints and genuine complete schema/history
read-only before writing. Each plan executes on the **same physically verified
schema-owner TLS connection**, in its own transaction, with rollback on failure.
Catalog reapplication fails the existing empty-catalog guard. Nothing is executed
by builds, installs or read-only modes. Do not use `db:seed`, the demo allocator,
`db push`, `migrate dev`, `migrate reset` or `migrate resolve --applied` for this step.

Remove the schema-owner URL/preparation switch from the shell; supply the runtime
URL and the Production application variables instead. Run configuration and then
read-only runtime permissions checks:

```powershell
Remove-Item Env:COMMERCEHUB_SCHEMA_DATABASE_URL, Env:COMMERCEHUB_SCHEMA_PREPARATION -ErrorAction SilentlyContinue
# Inject DATABASE_URL for commercehub_app_runtime and the app/auth/SMTP variables privately.
node --import tsx scripts/production-readiness.ts --check-config
node --import tsx scripts/production-readiness.ts --preflight-runtime
```

The first command makes no connection. The second verifies actual TLS/identity,
role restrictions, SELECT permissions, required auth/cart writes and prohibited
catalog/inventory/payment/new-order writes. It does not exercise those writes.
It also requires exactly the eight approved INR variants with unchanged paise
prices and zero persisted inventory, not only the public UI's zero-stock overlay.
Remove schema-owner secrets from any deployment environment before proceeding.

## Deployment checklist and remaining gates

1. Review/commit this change and the existing application/migrations together;
   ensure no `.env*`, `.local`, generated plans or credentials are staged.
2. Provision independent production infrastructure and complete the reviewed
   preparation procedure above. No live production target is attested by offline tests.
3. Approve the INR display manifest and zero-stock policy. Never import test/demo
   stock, customers, orders, payment attempts or synthetic history.
4. Set Production-only Vercel variables and canonical HTTPS domain; keep previews
   without production credentials. Select Node 22.x and Next.js, `npm ci`,
   `npm run build`, no migration/seed command in the build or install settings.
5. Run typecheck, lint, offline tests, build and offline configuration check in
   the intended environment. Review the readiness result before authorizing a deploy.
6. After a separately authorized deployment, smoke-test storefront/product modal,
   INR display, empty/out-of-stock cart, sign-up/sign-in/sign-out, email delivery,
   ownership-protected order history and graceful database failures. Verify direct
   payment endpoints return 503, no Razorpay script/request occurs, and the portfolio
   notice is visible. These smoke tests are not an authorization for real payments.

For a Vercel CLI deployment, use an authorized clean checkout with Node 22 and
the validated Production-only project settings. Review the exact source snapshot,
then, **only after deployment authorization**, run:

```powershell
npm ci
vercel deploy --prod
```

Alternatively authorize the reviewed Production-branch Git deployment in Vercel.
Do not deploy this mutable operator folder or upload local SQL/credentials. Vercel
must run `npm run build` with no migration or seed hook; default Next.js output
directory applies. Preview is intentionally rejected by policy even if credentials
were accidentally supplied; do not weaken that policy to obtain a preview URL.
Restrict smoke tests to your authorized account: verify email-code delivery and
session persistence, cross-account order isolation, cart/favorites, zero-stock
messages and disabled checkout. POST payment endpoints must return 503, with no
Razorpay asset/request. Do not send authentic webhooks or test payment credentials.
If a smoke test fails, stop public promotion/roll back the application deployment;
do not reset the database or rewrite migrations/history.

Remaining operational gates: actual production host/database/roles and permissions,
real read-only preflight results, reviewed application of schema/catalog/grants,
explicit price approval, canonical domain/SMTP delivery, and deployment authorization.
The INR PostgreSQL acceptance suite already passed; it is not repeated here.

## Files changed in this implementation batch

- Configuration: `.env.example`, `.vercelignore`, `next.config.ts`, `package.json`,
  `package-lock.json`, `prisma.config.ts`, `prisma/dev-database.ts`.
- Runtime policy: `src/lib/deployment-policy.ts`, `src/lib/production-database.ts`,
  `src/lib/portfolio-catalog.ts`, `src/lib/prisma.ts`, `src/lib/server/catalog.ts`,
  `src/lib/catalog-mapper.ts`, `src/lib/cart/mapper.ts`, `src/lib/orders/pricing.ts`,
  `src/lib/auth/policy.ts`, `src/lib/payments/feature.ts`, `src/lib/payments/razorpay.ts`.
- Pages: `src/app/layout.tsx`, `src/app/error.tsx`, `src/app/orders/[id]/pay/page.tsx`.
- Operator/test utilities: `scripts/production-plan.ts`,
  `scripts/production-readiness.ts`, `scripts/production-config.test.mjs`,
  `src/lib/deployment-policy.test.ts`, `scripts/payment-hardening-cases.mjs`,
  `scripts/provision-inr-demo.mjs`, `scripts/provision-inr-demo-runner.mjs`,
  `scripts/test-orders-postgres.mjs` (production execution prohibition only).
- Documentation: `README.md`, this document. Local review artifacts are generated
  under ignored `.local/production-review/`; they contain no secrets and are not
  executable deployment hooks.

Earlier working-tree changes are preserved. No reviewed migration SQL, approved
fingerprint or historical record was modified by this batch.

## Validation results

- Full offline suite: **246 passed, zero failed**, including the production
  gateway/route kill-switch case and synthetic historical USD recovery cases.
- Final focused deployment-policy/configuration checks: **39 passed, zero failed**;
  the final Prisma routing edge cases also passed individually. Synthetic CLI
  configuration checks made no connection and verified sanitized failure output.
- Final TypeScript, ESLint, JavaScript/TypeScript syntax, Prisma schema validation
  and five migration fingerprints passed. Review-only catalog/grants artifacts
  were generated locally; no SQL was executed.
- Production build passed compilation, typecheck and all **22 routes**. Ordinary
  repeated local builds hit OneDrive `EPERM` while deleting an old `.next/static`
  directory, including outside the sandbox. Validation temporarily set
  `cleanDistDir: false`; the exact original `next.config.ts` bytes were restored
  immediately afterward. No cleanup workaround is committed. A clean CI/Vercel
  checkout must pass the standard build before deployment approval.
- No live production preflight, migrations, catalog/role writes, PostgreSQL
  acceptance rerun, Razorpay requests or deployment was performed. Both payment
  flags remain disabled in application environment files.

References: [Vercel Node versions](https://vercel.com/docs/functions/runtimes/node-js/node-js-versions),
[Vercel upload exclusions](https://vercel.com/docs/deployments/vercel-ignore),
[Prisma 7 production migrations](https://www.prisma.io/docs/orm/v7/prisma-migrate/workflows/development-and-production).

## Final offline preparation — 22 November 2026

**READY FOR MANUAL PRODUCTION SETUP.** This is readiness of the offline tooling,
not attestation of a live Neon target or authorization to initialize or deploy.

- Fixed schema-owner preflight rejecting membership of its own role. Schema
  preparation now verifies database/public-schema ownership and CREATE privileges,
  which are needed to apply the grants as well as create tables. Runtime role
  restrictions remain enforced.
- Added explicit manual initialization and hash-approved plan commands above.
  There are no install, build or runtime hooks for these operations. Real Prisma
  migration history remains mandatory; existing records/history are never reset,
  adopted, baselined or fabricated. Runtime preflight verifies stored catalog
  prices and inventory read-only.
- Source changes in this continuation: this guide,
  `scripts/production-readiness.ts`, `scripts/production-operations.ts`,
  `scripts/production-operations.test.ts`, `src/lib/production-database.ts` and
  `src/lib/deployment-policy.test.ts`. In the ignored private `.env.local`, made
  the previously unset public payment flag explicitly false; both flags are false.
- Final focused offline suite: **118 top-level tests passed, zero failed**,
  including the nested synthetic payment-hardening cases. Coverage includes
  deployment policy/configuration, operator authorization/plan tampering, schema
  ownership, approved INR/zero inventory, auth/session/OTP/forms, cart, catalog,
  payment blocking and historical USD compatibility. The earlier 246-test run
  and isolated PostgreSQL acceptance results remain preserved; live acceptance
  was not repeated.
- TypeScript, warning-free ESLint, Prisma schema validation and all five unchanged
  migration fingerprints passed. Clean production build passed with all 22 pages,
  using `VERCEL=1`, `VERCEL_ENV=production` and synthetic production settings with
  database sockets blocked. Local development dotenv files were reversibly hidden
  and restored for that build. Network access was needed only for Google Fonts.
  Old build artifacts were archived under ignored `.local/production-final/`;
  `next.config.ts` was not modified or weakened. Do not deploy this synthetic
  local build; Vercel must rebuild the reviewed source with real Production settings.
- Luxury UI/source and the completed 28 browser checks were preserved; no UI
  behavior changed and no further browser QA was needed. No live database
  connection, migration, provisioning, SMTP delivery, gateway call or deployment
  was performed. Logs are in ignored `.local/production-final/`.

Remaining manual gates are the independent Neon project/endpoint and restricted
roles, real read-only preflight results, explicit authorization for initialization
and catalog/grants, price approval, canonical domain and SMTP verification,
Production-only Vercel settings, deployment authorization and post-deploy smoke
tests. Preview deployments remain refused by policy.

## Canonical domain transition

The canonical origin is now `https://commercehub-aman.vercel.app`. The former
`commercehub-ashen.vercel.app` hostname was already absent from the project's
domain/alias configuration and returned 404 when checked. The operator explicitly
requested leaving domain assignments unchanged and not restoring it.

The new hostname was verified over certificate-validated HTTPS (HTTP 200) and
through the authenticated Vercel API as assigned to the existing READY Production
deployment in project `commercehub`, running Node.js 22.x. Changing a hostname or
an environment variable does not update the source/configuration of that running
deployment.

The existing Production `BETTER_AUTH_URL` entry was updated to the exact new
origin, preserving its ID, type and Production-only scope. All unrelated
environment entries were unchanged, including the Better Auth secret and
restricted runtime database credentials. Secret values are not readable through the audit;
the protected cloud build must validate the new value when a release is authorized.
Do not weaken the canonical-origin guard or override build environment values.

Better Auth's base URL and trusted origins already derive from `BETTER_AUTH_URL`.
The existing CSRF checks require that exact origin. Secure session cookies are
host-only, HttpOnly and SameSite=Lax; do not broaden their Domain to share sessions
with another hostname. Users need to sign in again on the new hostname. OTP email
verification remains in the existing flow; no email is sent during offline checks.
No OAuth provider callback or additional trusted origin is added by this change.

Publication and release require **separate authorization** after review:

1. Review the domain-change commit and its parent. Include only this guide,
   `src/lib/deployment-policy.ts`, `scripts/production-config.test.mjs`, and the
   two changed authentication test files. Exclude the unrelated untracked
   Razorpay report, `prisma-full-schema-check.sql`, `.env*` (except the existing
   public template), `.vercel` and `.local` artifacts. Do not amend the published
   initial commit or force-push.
2. After push authorization, publish the reviewed commit to the existing private
   `Aman786-arch/commercehub` repository, branch `master`, and verify the remote
   commit. Do not reuse the first-release upload snapshot: it contains the old
   commit and canonical guard.
3. Prepare a fresh source directory from that exact committed tree, with only
   `.vercel/project.json` added for the verified existing project linkage. Use
   the existing `.vercelignore` and dry-run upload checks to verify that all
   uploaded file blobs match the new commit. Include no local environment files,
   SQL plans, browser profiles or prebuilt output.
4. After deployment authorization, rebuild that source using the existing
   protected Vercel Production configuration. Verify project identity, Node.js
   22.x, all 13 Production-only variables, both payment flags false, new canonical
   origin, and upload manifest before running `vercel deploy --prod`. Do not use
   environment overrides, `--prebuilt`, migrations or provisioning. The previous
   commit's guard deliberately rejects the new auth origin; do not redeploy it
   with the changed environment.
5. Confirm READY state, deployed commit and alias assignment, then check the new
   homepage/catalog, login/register pages, anonymous protected routes and payment
   endpoints (503). In an authorized user session verify sign-in/sign-out,
   host-only secure cookies, email OTP verification/resend and protected account
   access. Confirm foreign-origin requests remain rejected. Actual SMTP delivery
   and signed-in behavior cannot be claimed from anonymous or offline checks.

No database, inventory, catalog, migration, grant, payment enablement, domain
assignment, push or deployment is part of preparing this transition. Public
Production remains payment-disabled. The canonical switch becomes operational
only when the newly reviewed source is deployed with the updated Production
environment; until then the existing deployment retains its previous auth origin.

Transition validation passed 91 focused offline tests covering authentication,
OTP verification, secure cookies, old-origin rejection, production build policy
and payment-disabled responses. ESLint and a clean protected Production build
passed; that build used synthetic configuration with database sockets blocked.
Live anonymous checks on the new hostname returned 200 for the homepage,
login/register and session endpoint, and 503 for payment initiation, verification
and recovery. These are not end-to-end production sign-in or SMTP-delivery tests.
