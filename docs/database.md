# CommerceHub database setup

Current currency policy: **INR only for new commerce**. Existing USD rows are retained for historical reads and capture recovery, never relabelled or converted. See [the cutover plan](#inr-only-commerce-cutover) below; older USD seed notes describe the superseded implementation.

The storefront reads PostgreSQL on the server and passes serializable catalog DTOs to its existing interactive client components. The original `src/data/products.ts` remains the seed source, not a runtime fallback. Development seeding is an explicit CLI operation, separate from installation, client generation, builds, and page rendering. The storefront uses read-only transactions; seed scripts never create databases, apply migrations, delete records, or reset data.

## Compatibility and packages

- Prisma CLI, Prisma Client, and PostgreSQL adapter are pinned together at **7.10.1**. This version supports the installed Node.js **22.17.0** (`^22.12`) and TypeScript **5.9.3**. Use a supported Node.js 22 release, at least 22.12.
- `@prisma/adapter-pg` includes the `pg` driver; the application does not need another direct driver dependency.
- `@next/env` matches Next.js **16.4.6** and loads `.env*` files for Prisma CLI commands using Next.js precedence, including `.env.local`. CLI loading defaults to development mode unless `NODE_ENV=production`; shell environment variables take precedence. No dotenv dependency is needed.
- `server-only` prevents importing the database helper into client components.
- The `prisma-client` generator writes TypeScript ESM to `src/generated/prisma`, which Next.js compiles with the existing ESNext/bundler settings. The package module type, Next.js configuration, and TypeScript configuration are unchanged.
- Use a maintained PostgreSQL release; PostgreSQL 16 or 17 is a suitable local development target. No PostgreSQL service, container, or cloud resource is provisioned here.

## Models

All five models use UUID primary keys, `createdAt`, and `updatedAt`. Timestamps use `TIMESTAMPTZ(3)`. UUID defaults and `@updatedAt` are supplied by Prisma Client: direct SQL inserts must supply UUIDs and `updatedAt`, and direct SQL updates must maintain `updatedAt` themselves.

| Model | Main fields | Relations and rules |
| --- | --- | --- |
| Category | `name`, unique `slug`, optional `description` | One category has many products. Deleting a category referenced by a product is restricted. |
| Product | `name`, unique `slug`, optional `description` and `brand`, `status`, `categoryId` | Exactly one category; many images and variants. Status is `DRAFT` (default), `ACTIVE`, or `ARCHIVED`. |
| ProductImage | `productId`, `url`, `altText`, `position` | Belongs to one product. `(productId, position)` is unique; order ascending to display. Position zero is the primary image. |
| ProductVariant | `productId`, globally unique `sku`, `name`, `priceMinor`, optional `compareAtPriceMinor`, `currency`, `isActive` | Belongs to one product. Has zero or one inventory record. Default name is `Default`, currency `INR`, active flag `true`. |
| Inventory | unique `variantId`, `quantity` | One record per variant at most. Quantity defaults to zero. Missing inventory means unavailable, not unlimited stock. |

Use a default variant even for a product without size or color options. Price and currency live only on the variant, avoiding conflicting product-level prices. A product can have no variants while it is a draft; publishing code must require at least one active, priced variant. Create the variant and its inventory row together in a transaction when adding a sellable item.

Deleting a product cascades to its images and variants; deleting a variant cascades to inventory. Prefer `ARCHIVED` or `isActive: false` for routine retirement. Cascades do not run until a caller explicitly deletes a parent.

Unique slugs and SKUs use PostgreSQL's default case-sensitive behavior. Future write handlers must normalize slugs to lowercase and SKUs to a consistent case, and validate nonempty names, slugs, SKUs, URLs, and alt text. No admin or write API is added in this task.

## Money and inventory constraints

`priceMinor` and `compareAtPriceMinor` are PostgreSQL integers, never floating-point amounts. INR uses paise: **₹1,299.00 = 129900**. Currency defaults to `INR`, and the migration checks for three uppercase letters. Currency conversion is not implemented. Values must fit a signed 32-bit integer (at most 2,147,483,647 minor units). Convert decimal user input with decimal-safe parsing in future write handlers.

The initial SQL migration includes PostgreSQL `CHECK` constraints for:

- `Inventory.quantity >= 0`.
- `ProductVariant.priceMinor >= 0`.
- `compareAtPriceMinor IS NULL OR compareAtPriceMinor >= priceMinor`.
- Three uppercase currency letters.
- `ProductImage.position >= 0`.

Prisma Schema Language cannot represent these checks. Keep the custom SQL when reviewing or generating future migrations. `prisma validate` verifies the Prisma schema, not execution of these database constraints. The constraints take effect only after the reviewed migration is applied to a database.

Inventory is intentionally a single available-stock count per variant: no warehouse, reservation, or stock-ledger models yet. Future purchase code should use an atomic conditional decrement (`quantity >= requested`) and a transaction. A nonnegative check prevents invalid stock but does not alone prevent overselling caused by stale read-then-write logic.

Useful indexes include unique category/product slugs and variant SKUs; product `(categoryId, status)` and `(status, createdAt)`; variant `(productId, isActive)`; unique image `(productId, position)`; and unique inventory `variantId`. Unique indexes also cover their relevant foreign-key lookups, avoiding redundant indexes.

## Validation without a database

From the project root:

```sh
npm ci
npm run db:validate
npm run db:generate
npm run lint
npm run typecheck
npm run build
```

`postinstall`, `typecheck`, and `build` generate the client. Generated files are ignored by Git and ESLint. Generation never migrates a database. Prisma config omits the datasource URL when none is provided, so schema validation and generation need no credentials. A CLI command that actually needs PostgreSQL will fail without a URL.

The initial migration was authored to match `prisma/schema.prisma`, including the checks above. The offline `prisma migrate diff` CLI returned no SQL in this environment, so its output was not used. The migration was reviewed but **not applied or executed against PostgreSQL**. Do not replace it with a fresh schema-only diff, which would lose those checks.

On Windows PowerShell with restricted script execution, use `npm.cmd` and `npx.cmd` instead of `npm` and `npx`.

## Before connecting a development database

1. Prepare a **new, empty local development database** and a dedicated role that owns its schema. Configure PostgreSQL yourself; this project does not create a database or user. Do not point the initial migration at an existing database with data or tables.
2. Copy `.env.example` to `.env.local` without overwriting an existing environment file. Replace every angle-bracket placeholder with your own connection details. `.env.local` remains ignored. Never commit credentials or use a `NEXT_PUBLIC_` database URL. Percent-encode special characters in URL credentials. Keep remote TLS verification enabled if you later choose a remote development server.
3. Verify the target host and database name locally without sharing or logging the full connection URL. Review `prisma/migrations/20261117000000_initial_catalog/migration.sql` and the model/delete behavior above.
4. **Only after choosing that empty development database and approving the SQL yourself**, apply the checked-in initial migration with:

   ```sh
   npx prisma migrate deploy
   npx prisma generate
   ```

   This step writes schema objects and migration history to the target database. It is a future setup step and was not run as part of this implementation. `migrate deploy` applies the reviewed SQL without requiring a shadow database. Do not run `db push`, `migrate reset`, or a reset prompt against an existing database.
5. Restart Next.js after changing environment variables. Import `getPrisma` from `@/lib/prisma` only in **Node.js server code**. The catalog loader already uses it at request time; do not put it in a client component or static prerendered code. The first real query opens the connection. The helper reuses a pool across development reloads and reports a clear error for missing/placeholder credentials, which the public loader converts into a generic unavailable state.
6. Run database integration tests against that disposable development database before introducing database-backed pages. Test duplicate slugs/SKUs, negative inventory and prices, foreign keys, cascades, and concurrent stock updates. None of those database execution tests can be claimed from offline validation.

For later schema changes, use a separate disposable development database and Prisma's normal migration review workflow. Do not use `migrate dev` against shared or production databases; it can require a shadow database and may propose resets. An existing populated database requires a separate baselining/reconciliation plan before using this initial migration.

The development seed now uses the explicit INR v1 price book and new versioned product slugs/SKUs. Existing USD variants are retained unchanged and excluded from new commerce. No exchange rate or currency conversion is used.

## Safe development catalog seeding

The database schema must already exist. These scripts do not apply migrations. They load `.env.local` through `@next/env` without printing credentials, reject non-development `NODE_ENV` values, require the URL database path to be exactly `commercehub_dev`, and query PostgreSQL's `current_database()` and `current_schema()` on the same transaction before any catalog writes. Only `commercehub_dev/public` is accepted.

```sh
npm run db:test-seed
npm run db:seed
npm run db:verify
```

`db:seed` generates the Prisma Client, then executes `prisma/seed.ts` through the `tsx` development dependency. Prisma's integrated `npx prisma db seed` is also configured; generate the client first when using it directly. Neither command runs during install, build, or migration automatically.

The source of truth is the existing `src/data/products.ts`. `prisma/catalog.ts` maps its four categories and eight products to stable lowercase category/product slugs and `CH-<MOCK-ID>-DEFAULT` SKUs. It preserves names, descriptions, brands, image paths, image alt text, and category relationships.

INR v1 prices are explicit integer paise literals, independent of the historical USD price book. For example, the new headphones price is `priceMinor: 299900, currency: "INR"` (?2,999). Decimal rupee input is parsed by `rupeesToPaise` with decimal text and BigInt arithmetic; negative, over-precision and out-of-range inputs are refused. No historical price is converted or overwritten.

Each product receives its primary image at position zero, one `Default` variant, and one inventory record. New inventory starts at **10 illustrative units per variant**. The mock color swatches are not real variant definitions and are not expanded into invented size/color combinations. New products are `ACTIVE`; existing status and active flags are preserved.

The seed is **insert-only**: existing matching records are reused without updates, so IDs, timestamps, stock quantities, extra images/variants, and unrelated data remain intact. If an existing category/product/image/variant disagrees with the source catalog, the seed refuses the conflict and rolls back the entire transaction. Resolve such conflicts manually after review; rerunning the seed never repairs or overwrites them. Existing inventory is checked for nonnegative integer quantity and is never replenished or reset. Missing inventory rows alone are created with the documented initial quantity.

All writes are in one transaction after confirming the actual database identity. A transaction-scoped advisory lock serializes these seed scripts; unique database constraints remain the final duplicate guard. A collision with an unrelated concurrent writer aborts the transaction instead of replacing a record.

`db:verify` is read-only at the PostgreSQL transaction level (`SET TRANSACTION READ ONLY`) and uses a repeatable-read snapshot. It checks four seed categories, eight seed products, primary images, default variants/SKUs, INR current/compare-at paise prices, foreign-key relationships, and inventory records. It also checks for negative inventory anywhere in the development catalog. Its report distinguishes whole-database totals from seed-owned counts, so unrelated records are allowed. Existing stock need not equal 10 because the seed must preserve adjustments.

The verifier emits a SHA-256 fingerprint of the ordered seeded records (including IDs, timestamps, and stock) and whole-table counts. To confirm idempotency, run seed + verify twice. The second seed should create zero rows, and both verification fingerprints and counts should match when no independent writes occur between runs.

`db:test-seed` runs database-free checks for decimal currency conversion, versioned seed identifiers, INR paise semantics, and refusal of wrong-database/production targets. Operational failures use sanitized error codes rather than raw connection errors, so credentials are not included in CLI output.

## Database-backed storefront

`src/app/page.tsx` is a Server Component. An async child calls `await connection()` outside the database error handler and inside a Suspense boundary, as required by the installed Next.js 16 Cache Components behavior. Database work runs only after an incoming request, never during static generation, even if `.env.local` is present. The prerendered shell contains the existing premium layout and an honest loading state, not mock products. No deprecated `dynamic = "force-dynamic"` setting or cache configuration changes are needed.

`src/lib/server/catalog.ts` is protected by `server-only`. It opens a repeatable-read, read-only transaction, confirms `commercehub_dev/public`, and selects categories, `ACTIVE` products, ordered images, active variants, stored prices/currencies, and inventory. SQL filters exclude draft/archived products and inactive variants; the mapper also checks status defensively. No database record is modified to make it public. Categories with no displayable public products are omitted. Active products without an active priced variant are not displayed; products without stock remain visible as unavailable.

`src/types/catalog.ts` contains plain DTO contracts. Dates become ISO strings; all money stays in integer minor units. `src/lib/catalog.ts` formats prices using each currency's minor-unit precision (including JPY/KWD), sorts by stored prices or creation times, and excludes legacy non-INR variants from sellable bags rather than inventing conversions. A deterministic available/default variant supplies the product card price; quick views allow choosing other active variants. The bag uses actual variant IDs and limits quantity to the fetched stock snapshot. It is still a session-only demo, without reservation, authentication, or payment functionality.

Category photography remains editorial presentation art keyed by the queried category slug; it does not supply category identities or mock catalog records. Unknown categories use a queried product image. Product images come from SQL; missing or unconfigured external image URLs use an explicit "Image unavailable" asset. Only local image paths are rendered until remote image sources are deliberately configured. The schema has no real color swatches or bestseller rankings, so these are not reconstructed from the old mocks; sale badges are derived from stored compare-at amounts.

Connection, schema, target-name, or invalid-data failures return a generic unavailable catalog with a retry action. Empty public catalogs have a distinct empty state. No raw database errors, URL, credentials, Prisma models, or Prisma runtime are sent to client components. There is no persistent catalog cache, so changes to product status or inventory are reflected on the next request. Existing in-memory bag/favorites reset when the page reloads.

Checks:

```sh
npm run test:catalog
npm run lint
npm run typecheck
npm run build
# With a separate terminal running npm run dev:
npm run db:verify-storefront -- http://localhost:3000
```

The last command is read-only and confirms all eight seeded rows are `ACTIVE`, compares real IDs/slugs against the actual server loader and development HTTP response, and checks that the database URL is absent from HTML. It requires a running local server and development environment. `node --conditions=react-server` allows this diagnostic CLI to import the server-only loader without weakening the client boundary. It does not bypass the target-name checks. Mapping/filter/error tests use local fixtures and never contact a database.

## References

- [Prisma 7 prerequisites and driver adapter setup](https://www.prisma.io/docs/guides/upgrade-prisma-orm/v7)
- [Prisma config](https://www.prisma.io/docs/orm/v7/reference/prisma-config-reference)
- [Custom SQL migrations](https://www.prisma.io/docs/orm/v7/prisma-migrate/workflows/unsupported-database-features)

## INR-only commerce cutover

New product variants, public catalog, cart additions/previews, checkout quotes,
orders and gateway order creation use INR. Money is stored as integer paise:
100 paise = INR 1.00. Razorpay POST amounts are sent unchanged in paise, not
multiplied a second time. New provider orders below 100 paise are rejected.
INR uses en-IN rupee formatting and Indian digit grouping. Historical USD screens
use their stored currency with the existing formatter. Auth emails contain no
prices, so no currency-bearing email template needs changing. New address forms
default to India; existing saved shipping snapshots retain their own country.

### Explicit INR v1 price book

These are independent catalog list prices, not exchange-rate conversions. The
source of truth is src/data/products.ts in integer paise. Confirm these business
prices before production import.

| Product | New INR list price | Stored paise | Compare-at INR |
| --- | ---: | ---: | ---: |
| Studio Wireless Headphones | 2,999 | 299900 | 3,999 |
| Arc Lounge Chair | 18,999 | 1899900 | — |
| Everyday Carry Backpack | 2,499 | 249900 | — |
| Everyday Runner | 3,499 | 349900 | 4,499 |
| Lowline Lounge Sofa | 42,999 | 4299900 | — |
| Daybreak Analog Watch | 4,999 | 499900 | — |
| Soundroom Speaker | 3,999 | 399900 | — |
| Evening Task Lamp | 1,799 | 179900 | — |

The prepared seed creates new *-inr-v1 product slugs and CH-INR-V1-* SKUs. It never
updates legacy USD prices or links old order items to new variants. Existing
conflicts abort the whole seed rather than overwriting rows. New inventory starts
at zero so the cutover cannot duplicate physical stock from old SKUs; actual stock
must be allocated in a separate reviewed operation. Existing stock is never reset.
The seed remains restricted to commercehub_dev and refuses production; it is not a
production importer and is never part of the build/deployment command.

### Historical boundary and payment recovery

Old USD catalog variants are filtered from the public catalog and are unavailable
for new cart operations. Existing cart lines may be removed but never interpreted
as INR. New checkout rejects USD and mixed-currency carts. The quote-policy version
is foundation-inr-preview-v2, invalidating stale quotes. Existing idempotency keys
are resolved before repricing: replay returns the original immutable USD order,
not a newly priced INR replacement. Original Order/OrderItem/PaymentAttempt values,
IDs, currencies and amounts are never rewritten by this cutover.

Payment initiation and POST /orders accept INR only, including the atomic attempt
reservation. A historical USD order cannot start a new payment attempt. Existing
USD captures still pass signature/authoritative provider verification against
exact stored order/attempt currency, IDs and amounts. Durable evidence, settlement,
webhook replay and authenticated recovery support that stored legacy currency;
no capture can cross currencies. Historical payment screens are recovery-only and
never open a USD checkout. Provider GET receipt lookup can recover a prior USD
order mapping but cannot create a replacement order. Row locks, stock transactions,
idempotency, request limits, throttles and both payment feature flags are preserved.

### Schema, isolated database and deployment

No schema change or new SQL migration is required: ProductVariant already defaults
to INR, and all monetary rows already store integer minor amounts plus currency.
A table-wide INR CHECK or bulk currency UPDATE would break historical data and is
intentionally absent. New application creation paths enforce INR; administrative
SQL writers must follow the same policy. All five approved migration files and
fingerprints remain unchanged. The isolated acceptance runner now creates INR
fixtures in a fresh namespace against the existing schema; old USD fixtures remain
untouched. No migration-history fabrication or new database requirement is added.

No seed, database validation query, migration, record update, payment or deployment
was executed for this implementation. Non-mutating validation uses Prisma schema
validation and local migration fingerprints, not a live migration/status command.

Remaining rollout steps, each separately reviewed/authorized:

1. Confirm the INR list prices and stock-allocation plan. Prepare a transactional,
   create-only production catalog import using these versioned identities, with
   explicit identity/role guards and a dry-run plan. Do not use the dev-only seed
   on production or reprice legacy variants in place.
2. Populate the isolated test project with approved INR fixtures/catalog stock and
   rerun the INR acceptance suite. Existing historical USD fixture rows need no
   reset. Verify a legacy USD read/replay/recovery alongside a new INR order.
3. Validate domestic INR Checkout/UPI/test-card flows using rzp_test credentials,
   the exact configured application origin, and a reachable HTTPS webhook with
   the matching signing secret. Test lost callbacks, provider replay, expiry and
   recovery without issuing a duplicate order or inventory decrement.
4. For Vercel, review the linked project/environment and scoped database URL,
   auth origin/secrets, Razorpay test keys and webhook secret. Keep both payment
   flags false in preview and production initially. Build with prisma generate
   and next build; no migrate/seed/reset belongs in this release's build command.
   The public flag is build-time configuration: enabling it later needs a newly
   reviewed build. Keep historical USD recovery enabled in the deployed code.
5. Review shipping/tax preview policy before any commercial launch. This currency
   cutover does not approve tax, shipping, refunds, catalog prices or stock.

[Razorpay amount/currency contract](https://github.com/razorpay/markdown-docs/blob/master/api/orders/create.md)
requires currency subunits; the adapter now sends exact INR paise.

Implementation validation: the full offline suite passed 200 top-level tests;
the synthetic server-payment wrapper passed all 10 cases, including historical
USD capture/replay/recovery, cross-currency rejection and exact INR paise POSTs.
The production build, TypeScript, ESLint, schema validation, syntax checks and
all five migration fingerprints passed. No live database operation was run.
A final focused regression pass is recorded with the completion report.

Files changed for this cutover: src/lib/commerce-currency.ts; src/data/products.ts;
prisma/catalog.ts, seed.ts, seed.test.ts, verify-seed.ts and verify-storefront.ts;
public catalog query/mapping/formatting and catalog tests; cart mapper/fixtures/tests;
order pricing, Prisma creation guard and order tests; payment initiation, gateway,
verification, settlement, webhook/recovery dependencies and currency fixtures;
checkout fields/cart copy/payment UI and the owned payment page; PostgreSQL/browser
fixture scripts and isolated import diagnostic; README, .env.example and current
commerce/database guides. Schema models, approved migration SQL/fingerprints and
unrelated existing work are preserved. Auth emails carry no monetary values.

Before allocating INR stock, review pending USD orders and captured payments;
do not clone old inventory quantities or allocate units still needed for legacy
settlement. The current application will intentionally show no sellable legacy
USD catalog if the new INR records/stock have not yet been provisioned.

Deployment note: the existing public-catalog database identity guard still expects
commercehub_dev/public. Confirm the intended Vercel production database policy
before provisioning/importing catalog data; do not silently relax that guard,
reuse the isolated commercehub_test URL, or bypass the development seed's target
restrictions. This INR batch changes currency policy, not database authorization.

Final focused commerce regression pass: all 159 top-level tests passed after the
shared INR policy imports and legacy-recovery updates. This includes the wrapper
executing all 10 synthetic server-payment cases. Both application payment flags
remain disabled; no live INR acceptance suite, seed, import or deployment ran.

Cutover sequencing: drain/disable old checkout writers while switching deployed
versions. A stale browser quote is rejected by the new INR policy, but an old
application instance must not remain a writer after the cutover. Do not perform
a mixed-version rollout that continues creating USD orders through old code.

Final build verification: the completed source tree passed compilation, TypeScript
and all 22 static routes using a temporary cleanDistDir=false validation override.
Standard repeat builds hit OneDrive EPERM while unlinking an old generated .next
build-ID directory (including an elevated retry). The supported override skipped
only old-output cleanup; next.config.ts was restored byte-for-byte afterwards and
has no diff. No permanent build/deployment configuration change was introduced.
Use a clean CI/checkout build directory for Vercel release validation; do not treat
this Windows/OneDrive artifact-cleanup issue as a reason to relax application guards.
