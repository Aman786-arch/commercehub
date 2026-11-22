# Separate Neon checkout acceptance configuration

> Current policy: all new commerce is INR-only. Legacy USD catalog entries are not sellable; historical USD orders/attempts retain their original currency and amounts. The older USD-specific sections below record prior implementation history. See the INR cutover section in docs/database.md for current pricing and rollout.

## Reviewed continuation runner (November 22, 2026)

For the already-migrated isolated test database, use the separate `--continue`
mode. The original `--run` and `--preflight` still require an empty database;
they are not continuation commands. The historical bootstrap results below do
not establish readiness for continuation.

Continuation requires the exact direct hostname pinned in `.env.test.local`,
`commercehub_test`, and login/current role `commercehub_sql_runner_restricted`.
It repeats the existing live socket/certificate/SNI/TLS checks, identity checks
and restricted-role checks on **every new physical pool connection**, before
raw SQL or Prisma can borrow it. The original bootstrap ran the five SQL files
directly with pg; it did not create Prisma migration records. Continuation accepts
an absent history table only after verifying the expected schema from all five
fingerprint-verified SQL files. If history exists, exactly five completed,
non-rolled-back records with reviewed checksums and one applied step each are
required. Partial, extra or mismatched history fails. No history is fabricated,
baselined or altered, and no migration SQL runs in continuation mode.

Read-only schema checks cover all tables/columns, valid indexes with expected
uniqueness/table/columns, validated constraints on their expected tables, exact
reviewed trigger-function bodies/configuration, enabled triggers bound to their
expected tables/functions, enum labels, and DML privileges. They reject unexpected
fixture-table triggers and incoming CartItem foreign keys/rewrite rules. This is
not a full schema-definition diff: column types/defaults and constraint expressions
are not compared byte-for-byte. Local migration fingerprints remain unchanged.
Database/schema CREATE grants are required only by the empty-target bootstrap.
Project ownership still depends on the operator's Console/host pin.

The optional `node scripts/test-orders-postgres.mjs --preflight-continue` performs
only that read-only verification. After reviewing the code and target, the single
command to launch synthetic integration writes is:

```powershell
node scripts/run-orders-postgres.mjs --continue
```

The launcher supplies `NODE_OPTIONS=--conditions=react-server` and the tsx loader
only to its child process, forces both payment flags off, and removes inherited
application database URLs, pg connection defaults and Razorpay credentials. No application environment file is loaded
or changed. Tests call real local stores/settlement exports with synthetic
`order_`/`pay_` identifiers. HTTP/fetch calls are denied, and socket destinations
are restricted to the pinned host on port 5432; no gateway module is imported.
Coverage includes capture, duplicate capture, stock decrement once, cancellation,
expiry, insufficient stock, evidence mismatches, simultaneous captures, and a
real unique-payment constraint failure after stock deduction to verify rollback,
followed by explicit reconciliation of valid synthetic evidence.

Each run logs a UUID namespace used in fixture emails and catalog slugs. Cleanup
uses only exact CartItem IDs returned by this run's successful fixture creates,
plus their cart/variant IDs. It deletes those leaf rows in one bounded pg transaction and
retains all parent rows, inventory, payment evidence and immutable snapshots.
It never deletes by a broad namespace prefix or cascades through users, carts
or products. A single parameterized DELETE uses a 5-second lock timeout and
15-second statement timeout. Failure attempts rollback, marks the run failed,
and still closes Prisma and the pool. A failed rollback discards that connection.
Concurrent test batches drain all requests
before cleanup begins. There is no truncate, reset, drop or trigger bypass.
The continuation suite has not been executed against PostgreSQL as part of this
implementation; offline checks do not establish live readiness.

### Connection trace and offline verification

The launcher removes application connection URLs and pg environment defaults
before starting Node with the scoped React server condition and tsx. The runner
parses only `.env.test.local`, validates its exact database/role/host/TLS settings,
and constructs one explicit pg pool. Prisma receives that same external pool;
there is no second adapter pool configured from application environment values.
The runner installs `globalThis.commerceHubPrisma` before importing the services
and asserts that `getPrisma()` returns this exact client. `prismaOrderStore.run`,
`history`, `prismaPaymentStore.reserve`, `markReady`, `recordVerifiedCapture` and
`recordCaptureForReconciliation` all use this accessor. The offline import
diagnostic invokes each entry point with a sentinel client and confirms it stops
there before any SQL. Production source files and security behavior are unchanged.

Offline verification passed TypeScript, syntax, server-only imports, all 137
existing unit tests, and runner safety tests. The safety tests exercise missing
and malformed history, missing schema objects, identity/TLS failures, altered
functions/indexes/triggers, cleanup isolation/rollback, concurrent request draining,
and the installed pg pool's awaited connection hook and rejection behavior. The
Windows sandbox blocked tsx account lookup before tests loaded; the offline suite
passed when rerun outside that sandbox. No live preflight, migration, continuation,
payment, application-database connection or deployment was performed in this batch.

Remaining verification is the pinned endpoint's live read-only preflight and the
synthetic PostgreSQL suite after separate review. Object verification does not
establish historical execution records for raw SQL or independently attest Neon
project ownership. Retained fixtures accumulate intentionally under fresh run IDs.

The latest authorized **preflight and all 14 PostgreSQL acceptance checks passed**. The four reviewed SQL migrations and synthetic fixtures were created only on disposable commercehub_test after the operator confirmed Console project/hostname isolation from commercehub-dev. No development database connection, reset, credential change or deployment occurred. The SQL runner does not independently verify project ownership through the Neon API. See [full migration/test results](checkout-migration-review.md).

## Enter the private connection locally

1. In the Neon Console select the separately provisioned **commercehub-test** project. Confirm it is independent of the project holding `commercehub_dev`; do not use a populated branch copied from customer data. This setup does not create projects, databases, roles or grants.
2. Select its intended branch, database **commercehub_test**, and role **commercehub_sql_runner_restricted** in the Connect dialog. Turn connection pooling **off** and copy the direct PostgreSQL URI. Do not paste the URI into chat, command history, screenshots or tracked files. The project display name alone is not proof of isolation; confirm the endpoint belongs to this project in the Console.
3. Open the repository-root **`.env.test.local`** in your local editor. It has been created with an empty URL and hostname and is ignored by the existing `.env*` Git rule. Paste the private URI only into `COMMERCEHUB_TEST_DATABASE_URL`, between the quotes. Preserve URL-encoded password characters. Use `sslmode=verify-full`; optional `channel_binding=require` is accepted. The runner rejects pooled hosts and URL options which could override the inspected destination. Do not change `.env.local`, `DATABASE_URL` or `prisma.config.ts`.
4. Copy the exact **direct hostname** from this project's Connect dialog to `COMMERCEHUB_TEST_DATABASE_HOST`, without a scheme, port or path. This is an independent operator pin, not a way to prove the Neon project through SQL.
5. Leave the two confirmation values exactly as below. The database confirmation must equal the decoded database name in the URI path; it is **commercehub_test**, not `commercehub-test`, the role name, `true` or a password.

```dotenv
# Placeholder URI only; enter your real URI locally in the gitignored file.
COMMERCEHUB_TEST_DATABASE_URL="postgresql://commercehub_sql_runner_restricted:TEST_PASSWORD@TEST_DIRECT_HOST/commercehub_test?sslmode=verify-full&channel_binding=require"
COMMERCEHUB_TEST_DATABASE_CONFIRM="commercehub_test"
COMMERCEHUB_TEST_PROJECT_CONFIRM="commercehub-test"
COMMERCEHUB_TEST_DATABASE_HOST="TEST_DIRECT_HOST"
```

Only these four keys are permitted. Do not put `DATABASE_URL` or application/email/auth secrets in this file. The loader parses it without expansion or process-environment changes. Shell variables and normal Next environment files are not alternate test configuration sources. The old runner's `commercehub_checkout_test` name requirement has been replaced by the exact requested `commercehub_test` target.

## Privileges to verify before writes

The intended role needs LOGIN; CONNECT and database CREATE on **commercehub_test** (the initial SQL contains `CREATE SCHEMA IF NOT EXISTS public`); USAGE and CREATE on that database's `public` schema; PL/pgSQL USAGE; and execution of the built-in UUID/advisory-lock/hash functions. Database CREATE is a privilege scoped to this database, **not** the cluster-level CREATEDB role flag. Creating its own tables/types/functions/indexes gives it the ownership required to add FKs/checks/triggers and perform synthetic fixture DML. Superuser, CREATEROLE, CREATEDB, replication and BYPASSRLS are unnecessary and rejected by preflight, as is membership in administrative roles including `neon_superuser`.

Neon documents that roles created through Console/API/CLI receive `neon_superuser` membership. A least-privilege SQL-created role with explicit database/schema grants is the appropriate alternative. If this role was created via the Console, administrative membership is a likely blocker to review with the test-project administrator. **Do not run grant/revoke/create-role SQL now.** No password reset is needed or requested. Broad PUBLIC CONNECT permissions on other databases are not exhaustively audited by this runner; the test role must never be reused in the application project. See [Neon role management](https://github.com/neondatabase/website/blob/main/content/docs/manage/roles.md) and [PostgreSQL privilege inquiry functions](https://www.postgresql.org/docs/current/functions-info.html).

## Target and migration-history preflight

Prepared `--preflight` checks execute metadata queries inside `BEGIN READ ONLY` and never apply migrations or invoke tests. They require:

- Actual database, login/session role and current role equal the exact configured test identities, current schema `public`, and active client TLS on the same checked-out connection. The socket must be a live encrypted Node `TLSSocket`, use TLS 1.2/1.3, have an authorized certificate with no authorization error, and match the pinned host through SNI and an explicit `tls.checkServerIdentity` check. Driver certificate verification and its default hostname checker must not be disabled; `sslmode=verify-full` remains mandatory.
- All migration privileges described above, no unnecessary privileged role attributes or administrative memberships.
- No `_prisma_migrations` table and no user relations, enums/domains or functions. A nonempty database or managed/user object that trips this gate requires review; do not bypass the check or reset it automatically.
- Exactly the four local migrations below and their reviewed SHA-256 bytes. Changed files or extra migrations fail before a connection. Line-ending changes also require fingerprint review.

| Migration | SHA-256 |
| --- | --- |
| `20261117000000_initial_catalog` | `06ad32366580b99f0b26097c2601b1db8d5a2fbb95ce31ddb46e83e762f18ccd` |
| `20261117010000_customer_auth` | `a330e92e3bf1126ba5a67755a80954e3ecf11869a2933b5391212029f17c140c` |
| `20261117020000_persistent_cart` | `a380d8775c20a6c08923a86ad2f7f57771058955c5cbc68746283387dacf02f6` |
| `20261118010000_checkout_orders` | `5d15b15271c4b347e2bae9509a9c3b28623ccd4c8e932d6d77352183479c7cff` |

The runner is an empty-database raw-SQL acceptance harness, not Prisma migration deployment. It does **not** populate `_prisma_migrations`; after any later run the schema/fixtures remain, and another run will fail the empty-target gate. No reset or reconciliation is automatic. Existing history, failed migrations or pre-existing tables require a separate review. Do not run ordinary Prisma database commands: the unchanged `prisma.config.ts` loads normal `.env.local`/`DATABASE_URL` and is not a test configuration.

Future commands, shown for later approval only; none were executed during setup:

```powershell
# Offline configuration/fingerprint inspection only; no connection:
node scripts/test-orders-postgres.mjs --check-config
# Later authorized read-only live identity/privilege/history inspection:
node scripts/test-orders-postgres.mjs --preflight
# Only after successful reviewed preflight and explicit permission for test writes:
node scripts/run-orders-postgres.mjs --run
```

Without an explicit flag the runner only checks local configuration. Even `--run` repeats the preflight immediately before any SQL migration. Tests use a Prisma client constructed directly from the test URI, bound only in the isolated runner process; the normal `DATABASE_URL` is neither assigned nor loaded. The operator supplied Console verification and explicit test-write authorization for the completed acceptance run. The database is now populated with test schema/fixtures, so another preflight/run must fail the empty-target gate. No automatic resume, reset or Prisma deployment-history reconciliation is provided. Do not rerun the bootstrap or apply anything to commercehub_dev without a separately reviewed plan.

## TLS diagnosis and latest read-only results

Installed `pg` 8.23.1 and `pg-connection-string` 2.14.1 were inspected. The parser maps `sslmode=verify-full` to enabled SSL without disabling certificate or hostname verification. `pg/lib/connection.js` supplies the database hostname/SNI to `tls.connect` through `pg/lib/stream.js`. Node's secure defaults verify the trust chain and hostname. No certificate-validation override or TLS setting was weakened.

On the SAME live connection, the socket was encrypted, certificate-authorized without errors, its SNI matched the pinned host, and explicit Node hostname verification succeeded, while backend `pg_stat_ssl.ssl` was false. The previous failure was the use of this backend statistic as the sole client TLS gate. Neon routes through a proxy, so that statistic cannot attest to the separate client-to-proxy TLS session. It is now informational; failure of any client-side security check still stops the preflight before metadata queries. See [PostgreSQL SSL statistics](https://www.postgresql.org/docs/17/monitoring-stats.html#MONITORING-PG-STAT-SSL-VIEW), [Node TLS validation](https://nodejs.org/api/tls.html), and [node-postgres SSL parsing](https://github.com/brianc/node-postgres/blob/master/packages/pg-connection-string/README.md).

That earlier TLS-only rerun passed pinned direct hostname/configuration, all four SQL fingerprints, same-connection client TLS and certificate/hostname checks, read-only transaction, actual `commercehub_test` database, current/login `commercehub_sql_runner` role, public schema, required database/schema/language/function privileges, no unnecessary administrative attributes/memberships, no Prisma history and an empty user-object catalog. The backend SSL flag remained false and was reported only as evidence. Project display-name ownership had not yet been operator-confirmed. It did not execute migrations or integration tests. The subsequently authorized test-only migration and 14-check acceptance run is recorded at the top of this guide and in the [review report](checkout-migration-review.md). Application environment files and credentials remained untouched throughout.

## P2028 investigation after the failed continuation

The operator reported seven successful checks, then P2028 during eight same-key
submissions and a cleanup failure. The previous runner suppressed P2028 metadata
and cleanup details. Those lines cannot establish the original error subtype or
exact cleanup error. No live state was inspected in this investigation.

The concrete infrastructure defects were:

- pg's default 10-second idle eviction could remove the seven unused warmed
  connections during the first seven checks. Replacements repeat the full safety
  preflight inside Prisma's transaction acquisition path (maxWait=5000).
- Eight same-owner checkout transactions correctly serialize on the cart-owner
  advisory lock. Waiting consumes their 20-second running-transaction budgets.
  There is no evidence of a lost-update or duplicate-order production defect.
- Cleanup used Prisma's default 2-second acquisition/5-second execution budget
  and separate DELETE operations per CartItem, exposing it to cold startup and
  repeated round trips. Its catch discarded the error code.

The isolated pool now disables idle/lifetime eviction until explicit shutdown,
keeps all eight warmed connections, and still verifies every replacement. A
runner-only client facade forwards to real Prisma transactions with explicit
15-second acquisition/120-second execution budgets for the synthetic stress
suite. Eight-way checkout and five-way settlement concurrency, isolation levels,
locks and assertions remain intact. Production transaction limits and source
are unchanged. There are no automatic P2028 retries. Larger budgets support a
remote stress test; they do not prove production performance under load.

Cleanup now uses the same verified pg pool, a single exact-tuple DELETE, explicit
BEGIN/COMMIT/ROLLBACK and bounded SQL timeouts. It avoids Prisma's interactive
transaction timer and discards the connection if rollback fails. Error reporting
emits only allowlisted codes/categories, elapsed time and numeric pool counts;
raw messages/metadata stay private. Newly verified connections report duration.

Offline regressions use the installed Prisma engine, adapter and pg pool with a
non-network driver. They reproduce acquisition P2028 and execution-expiry P2028,
verify warm-client reuse, and demonstrate idle eviction repeating verification.
These are lifecycle tests, not PostgreSQL settlement acceptance tests. The exact
historical P2028 subtype and cleanup cause remain unproven because their details
were suppressed by the old runner.

Reruns create fresh owner UUIDs, product slugs, variant IDs/SKUs, idempotency keys
and gateway IDs. Active keys and advisory locks include the new owner; inventory
updates use the new variant and counts/history are owner-scoped. An earlier run
may have committed an order/address before a sibling timed out. Its records are
intentionally not discovered, reused or deleted by later runs. The residual risk
is accumulated synthetic data/storage or load from an old process still running,
not namespace reuse. No retained fixtures were inspected or deleted in this batch.
No migration SQL/fingerprint, payment flag, immutable snapshot or deployment was
changed. A fresh live continuation remains necessary to establish end-to-end
success; offline verification alone is not a SAFE TO RUN verdict.

Latest batch: all 181 offline tests passed, including the real-engine/non-network
P2028 regressions; TypeScript, ESLint, syntax checks, offline fingerprints and
the injected-client routing diagnostic passed. No live rerun was performed.

### Offline test entry point correction

`node --test scripts/checkout-test-prisma.test.mjs` now works with plain Node
22.17.0. That discovery file launches `checkout-test-prisma-cases.mjs` in a child
with tsx and the scoped react-server condition, removes inherited test-worker
context, and requires a nonempty test result. The generated TypeScript client is
imported only in that child. All four lifecycle cases execute; none are skipped.

Pool warmup acquires pairs and stops before the next pair if verification fails.
When connection 1 rejects, only connection 0 was successfully acquired and must
be released: `[0]` is correct, and connection 2 must never be attempted. Additional
tests cover a later failed pair (including a delayed successful sibling), release
of clients from earlier pairs, and complete successful warmup. The implementation
and every physical connection's security preflight are unchanged.

Latest validation after these corrections: 180 top-level offline tests passed,
including the wrapper that runs four child Prisma lifecycle cases. TypeScript,
ESLint, JavaScript syntax and offline migration fingerprints passed. Windows
sandbox account lookup blocked tsx; the offline suite passed outside that sandbox.
Both payment flags remain disabled. No database connection or continuation ran;
live completion of the previously failing PostgreSQL check remains unverified.
