# Isolated INR demo catalog provisioning

This allocator is exclusively for the already-migrated, isolated `commercehub_test`
database on the code-pinned direct Neon endpoint. It is not a production seed or
production stock importer. It does not read `.env.local` or load the application
Prisma client. The development seed remains unchanged at zero initial inventory.

Prices come directly from the reviewed `prisma/catalog.ts` INR manifest: headphones
299900, chair 1899900, backpack 249900, shoes 349900, sofa 4299900, watch 499900,
speaker 399900, lamp 179900 **integer paise**. These are explicit prices, not FX
conversions. Canonical `*-inr-v1` product slugs and `CH-INR-V1-*` SKUs are reused;
USD products, inventories, orders and payment attempts are never updated or deleted.

Each newly created canonical INR variant receives exactly **20 synthetic units**.
The inventory primary key is a deterministic, versioned allocation receipt bound
to the variant ID, full reviewed product manifest and original allocation size.
It is created in the same transaction as the variant. Reruns require the receipt
and preserve the current remaining inventory, including zero; they never replenish.
No new table or migration is required.

An existing variant without that receipt is ambiguous, including a zero-stock
variant from the development seed. Missing stock, changed prices/relationships,
disabled products/variants or stock outside 0..20 also fail closed. The allocator
does not adopt, repair or rename those rows. Stop and review that conflict; do not
delete old rows, change their IDs, or rerun with weaker checks. If canonical INR
variants are already present and unmarked, a separately reviewed allocation plan
is required before this provisioner can allocate them.

The wrapper scopes `NODE_OPTIONS=--conditions=react-server` and `tsx` to its child,
removes application/PG/Razorpay connection environment variables, and forces both
payment flags false. Only the four existing test configuration keys in private
`.env.test.local` are accepted. The hostname must also match the code-pinned endpoint,
the database must be `commercehub_test`, the exact role must be
`commercehub_sql_runner_restricted`, and TLS must be `verify-full`. The network
guard blocks HTTP and all other database endpoints. Every physical connection
must pass the existing read-only continuation preflight: actual database/login/role,
TLS socket/certificate/hostname, restricted role attributes and memberships, schema,
all five reviewed migration fingerprints, migration history when present, constraints,
indexes and triggers. Direct-SQL bootstrap history remains absent when absent;
no Prisma migration-history rows are fabricated. Additional user schemas and catalog
rewrite rules are rejected.

The write transaction uses an allocator advisory lock, bound parameters, explicit
`public` relations, row locks, lock/statement timeouts and the existing unique
constraints. All inserts commit together or roll back together. Errors are sanitized.
Lost commit responses are resolved with read-only preflight and an idempotent rerun.
There is no cleanup or deletion command.

From the repository root, the offline configuration/fingerprint check is:

```powershell
node scripts/provision-inr-demo.mjs --check-config
```

After reviewing configuration, the exact **read-only live preflight** is:

```powershell
node scripts/provision-inr-demo.mjs --preflight
```

After a successful preflight and review of its allocation plan, the controlled
provisioning command (writes only the isolated demo catalog) is:

```powershell
node scripts/provision-inr-demo.mjs --provision
```

These live commands have not been executed as part of this implementation.
Preflight checks both the target and catalog plan, but does not guarantee future
network availability. Keep both payment feature flags false during provisioning.

The next isolated PostgreSQL acceptance run, independently of catalog provisioning,
is `node scripts/run-orders-postgres.mjs --continue`. It creates its own run-scoped
fixtures and does not consume demo stock. Its new INR fixtures use 12901 paise
(₹129.01) to detect rounding mistakes; coverage retains settlement/concurrency,
idempotency, inventory and reconciliation tests. A separate synthetic USD snapshot
case checks exact historical capture settlement/replay and rejects new USD checkout
and attempts. Existing offline server cases separately exercise owned USD recovery
and forged/mismatched evidence rejection.

Before domestic Razorpay test-mode E2E: run the read-only preflight, resolve any
unmarked catalog conflicts, explicitly provision, and run the updated isolated
PostgreSQL suite. Then review a test-only application/database configuration and
Razorpay test credentials/webhook setup. Do not point the current application at
this database by weakening its `commercehub_dev/public` catalog guard. Vercel still
needs a separately reviewed production target guard, production INR import/stock
allocation workflow, deployment configuration and test-mode E2E evidence. This
demo allocation is not production inventory authorization. No deployment or flag
enablement is included here.

Offline validation for this batch passed: 208 full-suite top-level tests (including
the ten synthetic payment server cases), all ten final provisioner tests,
TypeScript, ESLint, Prisma schema validation, all five reviewed SQL fingerprints,
offline provisioner configuration and the production build (22 routes). JavaScript
uses `node --check`; TypeScript syntax uses the compiler because Node 22.17's
`--check` does not support `.ts` entry files even with the tsx import hook. No live
preflight, provisioning or PostgreSQL integration execution was performed.
