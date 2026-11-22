# Checkout migration review — 2026-11-18

Status: **PostgreSQL acceptance PASS on disposable commercehub_test**. The operator confirmed in the Neon Console that the commercehub-test direct endpoint matches the pinned test configuration and differs from commercehub-dev. All safety checks were repeated before writes, all four reviewed SQL migrations were applied only to commercehub_test, and all 14 integration checks passed. No application/development database connection, reset, credential/environment change, commit, push or deployment occurred. Approval to apply migrations to commercehub_dev is not implied.

## Latest authorized PostgreSQL acceptance results

Preflight PASS: exact test database/current/login role, pinned direct hostname, verify-full TLS with same-socket authorized certificate/hostname checks, restricted role attributes/memberships, required privileges, initially empty database/no migration history, and all four reviewed migration fingerprints. The backend SSL flag was informational; client TLS was independently verified on the same connection. Project separation was operator-verified in the Console, not queried through the Neon API.

Applied successfully, in order, with the test-only raw-SQL runner:

1. `20261117000000_initial_catalog`
2. `20261117010000_customer_auth`
3. `20261117020000_persistent_cart`
4. `20261118010000_checkout_orders`

All integration checks PASS:

1. Real Prisma creation: valid Indian phone, sealed immutable USD snapshots, no cart/stock effects.
2. Invalid total and inconsistent item subtotal rejection.
3. Deferred commit rejection for empty sealed and unsealed orders.
4. Idempotent replay, changed-payload rejection and different-key active-duplicate rejection.
5. Foreign order/address access and cancellation rejection, including SQL address ownership.
6. Forbidden order/item snapshot updates, post-seal inserts, deletion and reopening.
7. Idempotent/versioned cancellation, active-key release and forbidden terminal reversal.
8. Eight concurrent same-key submissions produce one order and one saved address.
9. Eight concurrent different-key submissions permit one active checkout.
10. Insufficient stock leaves no new order/address.
11. Expired pending records remain readable, reject expiry extension, allow cancellation and fresh checkout.
12. A transaction started before expiry cannot mark paid after crossing expiry, even with earlier verification evidence.
13. The actual trigger rejects verification evidence exactly equal to expiry while the live clock remains earlier.
14. The actual SQL predicate evaluated by PostgreSQL rejects exact clock/evidence equality and later times, while allowing strictly earlier values.

The runner was tightened before execution to stop immediately on the first migration/test failure and to log each completed migration. No failure occurred. The test schema and synthetic fixtures remain for review; no cleanup/reset was performed. Raw execution does not create Prisma `_prisma_migrations` deployment history. Do not rerun this empty-target bootstrap against the now-populated test database, nor attempt a generic Prisma deploy against it or commercehub_dev. Any future fresh fixture environment or resume/reconciliation workflow needs its own review.

Remaining limits: no real payment/provider evidence or atomic stock-commit flow is enabled; no authenticated browser checkout against a migrated development database was tested; preview shipping/tax, automatic pending cleanup, PII retention and operational payment/refund workflows still require separate production review. Exact live-clock equality is covered deterministically by the extracted SQL predicate; the real trigger is separately exercised for clock crossing and evidence equality. The earlier review below is historical and its pending/blocker statements are superseded by these live results.

## Evidence and findings

| Area | Result | Actual evidence |
| --- | --- | --- |
| Indian phone | PASS offline; PostgreSQL pending | `checkoutInput` accepts `+919876543210`. SQL line 128 contains one backslash: `'^\+[1-9][0-9]{7,14}$'`, not two. With PostgreSQL's normal `standard_conforming_strings=on`, this matches a literal plus and 8–15 digits. Do not double the backslash in this ordinary SQL literal. `^[+][1-9][0-9]{7,14}$` would avoid reliance on string-escape settings if desired. |
| Trigger syntax | Static review consistent; NOT database-validated | Three `LANGUAGE plpgsql SET search_path = public, pg_temp AS $$ ... $$` functions; balanced function/IF terminators; `"Order"%ROWTYPE`; BEFORE item/order guards; AFTER ROW deferred constraint trigger. No syntax defect found by inspection. Only actual PostgreSQL migration execution can confirm compilation and runtime record references. |
| Prisma 7 | PASS schema validation; runtime pending | `prisma validate` succeeds. UUID DB defaults, enum values, column types, relations/indexes align with the SQL. `@updatedAt` values are supplied by Prisma; raw writers must supply required `updatedAt`. CHECK constraints and triggers are SQL-only and absent from Prisma's schema representation. |
| Sealing | PASS static/unit review; SQL pending | `prisma-store.ts` creates parent plus nested item `createMany`, then seals in the same interactive transaction. `commercehub_order_complete` reads the final parent at commit, rejects unsealed/empty/>100-item/inconsistent currency or subtotal snapshots. `commercehub_order_item_guard` rejects inserts after sealing and all UPDATE/DELETE. |
| Immutable snapshots | PASS static/unit review; SQL pending | Order guard compares owner/key/hashes, monetary, shipping/contact, policy and timestamp snapshots. Items are immutable. Address deletion may null the pointer without changing shipping JSON. Variant deletion is restricted. Application reads are owner-filtered; this is not a PostgreSQL RLS implementation. |
| Cancellation | PASS static/unit review; SQL pending | Customer service permits pending → cancelled and repeat cancelled → cancelled. DB transition requires sealed parent, version +1, cancelled timestamp, null active key and absent payment evidence. Service uses owner/status/version conditional update. No inventory/cart changes. Other customer transitions are rejected. |
| Expired pending | Documented limitation | Expiry does not automatically change status/release the active key. Original idempotent retries return the original snapshot; a new key for the same quote remains blocked until the owner cancels. Cancellation remains permitted. No expiry worker exists. |
| Payment deadline | Fixed in source; PostgreSQL pending | SQL line 193 now rejects `NEW."paymentVerifiedAt" >= OLD."expiresAt" OR clock_timestamp() >= OLD."expiresAt"`. Both verification evidence and the live clock must be strictly before expiry. All unrelated timestamp defaults are unchanged. No payment endpoint exists. |
| Idempotency/concurrency | PASS unit/static review; PostgreSQL pending | `(userId,idempotencyKey)` unique, active checkout key unique, same cart-owner advisory transaction lock as cart writes. Same normalized payload/key returns original; changed payload gives 409; different key/same active quote gives 409. ReadCommitted statements after the lock should see preceding commits; this must be proven with independent database connections. |

**Correction made:** the pending-to-paid trigger uses `clock_timestamp()` and `>=` for both deadline comparisons. This is the migration's only SQL change in this fix. Keep trusted provider evidence and atomic inventory deduction as later payment prerequisites. Application services and Prisma models needed no change. Migration execution, trigger compilation and concurrency acceptance still require the isolated PostgreSQL run before approval.

PostgreSQL references: [function definition syntax](https://www.postgresql.org/docs/current/sql-createfunction.html), [string literal escaping](https://www.postgresql.org/docs/current/sql-syntax-lexical.html), [transaction versus wall-clock timestamps](https://www.postgresql.org/docs/current/functions-datetime.html#FUNCTIONS-DATETIME-CURRENT).

## Prepared PostgreSQL acceptance runner

`scripts/test-orders-postgres.mjs` is prepared but its SQL path has **not run**. Its safety gate was executed and stopped before any connection/SQL because the test variable was absent. The 23 isolated order tests include an offline SQL-source contract and expired-order ownership/cancellation/recheckout coverage; they are not PostgreSQL integration tests.

The runner requires a genuinely separate, initially empty disposable PostgreSQL database. It never falls back to `DATABASE_URL`; requires a test-specific database name and matching explicit confirmation; rejects destination-overriding URL parameters and matching application database names; checks actual `current_database()` and absence of user relations/enums/functions before any DDL. There is no drop/reset/truncate or cleanup. Failed runs retain test-only schema/fixtures for inspection. A repeat run needs a new empty disposable database. A URL or test-looking name cannot prove operational isolation: provision a role restricted to that test database, never a live/shared Neon database or populated branch.

Current setup uses the separate project **commercehub-test**, database **commercehub_test**, role **commercehub_sql_runner**. See [test-only Neon setup](neon-checkout-test-setup.md). The runner now parses only the gitignored `.env.test.local`; it does not load `.env.local`, alter the shell environment, or assign the normal `DATABASE_URL`. The former `commercehub_checkout_test` name/shell-based setup is superseded.

```powershell
# FUTURE commands only; none executed during configuration preparation.
# Offline file/URL/local-SQL fingerprint validation; no database connection:
node scripts/test-orders-postgres.mjs --check-config
# After explicit approval: read-only metadata checks, no migrations/tests:
node scripts/test-orders-postgres.mjs --preflight
# Only after preflight review AND approval of test-only writes:
node --conditions=react-server --import tsx scripts/test-orders-postgres.mjs --run
```

Do not change application `DATABASE_URL`, `prisma.config.ts` or `.env.local`. The gate requires the pinned direct Neon hostname, `sslmode=verify-full`, exact test role/database/project confirmation and no administrative role membership. PostgreSQL must support `gen_random_uuid()` and PL/pgSQL. The runner uses the installed `pg` dependency and generated Prisma client. No new dependency is introduced. Node.js must support `node:util.parseEnv` (the installed Node 22 does).

Only with explicit `--run` and after all safety checks, the runner executes the **exact four migration SQL files** in order (catalog, auth, cart, checkout) on the empty test database, creates synthetic `.invalid` users, a USD variant, stock and carts, and exercises the real Prisma order store/services plus direct SQL constraint probes. It pins reviewed SQL SHA-256 fingerprints and rejects unexpected migration directories, existing Prisma migration history, or user objects. It executes raw SQL and does **not create Prisma `_prisma_migrations` history**. A successful run does not mean Prisma deployment history was recorded. It does not use `migrate dev`, deploy, seed or reset commands. Tests cover:

- Valid sealed creation, the requested Indian phone, USD totals, unchanged cart/stock.
- Invalid totals, subtotal mismatch, empty/unsealed order commit failures.
- Identical-key replay, conflicting payload and different-key active duplicates.
- Foreign reads/cancellation/saved-address use, including SQL address-ownership guard.
- Forbidden order/item snapshot edits, inserts, deletion and reopening.
- Idempotent versioned cancellation, guard release and forbidden reversal.
- Multi-connection same-key and different-key concurrent submissions.
- Stock failure with no order/address persistence, expired pending read/cancel behavior and a new service checkout after cancellation.
- A real-trigger regression for a transaction that begins before expiry and crosses the deadline while its verification evidence remains strictly before expiry. It asserts the transaction-start and wall clocks straddle expiry before attempting the transition, isolating the clock guard from evidence equality.
- A real-trigger regression for `paymentVerifiedAt = expiresAt` while the wall clock remains before expiry.
- Exact live-clock equality cannot reliably be scheduled. A separate real-PostgreSQL predicate test extracts the actual migration guard, binds deterministic instants, and checks both clock/evidence equality, after-expiry rejection and strictly-before acceptance. It does not replace or patch the real trigger. Invalid transition tests always roll back, including if the guard unexpectedly accepts them. No test represents an actual provider payment.

Gate exit is blocked/nonzero when no test URL exists; do not report it as a passing integration suite. The SQL/application paths of this runner are unverified until executed on the approved isolated target. No existing customers, catalog, cart records or credentials were modified. This fix changes only the checkout migration's deadline line, order unit tests, PostgreSQL runner, this report and `docs/checkout-orders.md`.

Expired pending orders are retained without automatic status changes, payment or deletion. They still occupy their active-checkout key until explicitly cancelled. The owning customer can cancel safely and repeatedly, then use a **new** idempotency key for a new checkout. Retrying the old key returns the original cancelled order. Carts and stock remain untouched. No automated cleanup worker or retention deletion is implemented.

## Validation of the deadline fix

- `npm.cmd run db:validate`: PASS. Prisma models unchanged; migration SQL differs from its pre-fix copy by exactly the deadline comparison line. All timestamp defaults are preserved.
- `npm.cmd run test:orders`: 23 passed.
- `npm.cmd run test:orders:production`: 23 passed.
- `node --check scripts/test-orders-postgres.mjs`: PASS.
- `npm.cmd run lint`: PASS.
- `npm.cmd run typecheck`: PASS.
- `npm.cmd run build`: PASS, with `DATABASE_URL` empty in that build process only; no environment file changed.
- `node --conditions=react-server --import tsx scripts/test-orders-postgres.mjs`: **BLOCKED**, dedicated disposable test URL absent. The runner stopped before creating a pool, connecting or executing SQL.

At the earlier offline-fix stage the PostgreSQL run was a blocker. That acceptance run is now complete as recorded above. Migrations remain unapplied to commercehub_dev, and applying them there requires separate explicit review/authorization. No reset, credential change, commit, push or deployment occurred.
