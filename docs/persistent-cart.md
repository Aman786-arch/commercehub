# Phase 5: persistent shopping cart

> Current policy: all new commerce is INR-only. Legacy USD catalog entries are not sellable; historical USD orders/attempts retain their original currency and amounts. The older USD-specific sections below record prior implementation history. See the INR cutover section in docs/database.md for current pricing and rollout.

## Activation status

The cart implementation is ready for review. **The additive migration has been generated offline and has NOT been applied. No existing Neon customer, catalog, inventory, authentication or cart records were modified by implementation or tests.** Real environment files and credentials remain untouched. No dependency, payment, order, recovery or deployment feature was added.

Before applying the reviewed migration, guest bags work through the existing public catalog tables. Authenticated cart requests fail closed with a generic unavailable message while the new tables are missing; they never silently become guest/local account carts. Completing a guest transfer requires the new tables. Pending guest transfers are retained until success is confirmed. Do not advertise cross-device persistence as activated until the reviewed migration is installed and the isolated PostgreSQL acceptance checks below pass.

## Proposed database models and exact SQL

Review [the complete migration SQL](../prisma/migrations/20261117020000_persistent_cart/migration.sql) and `prisma/schema.prisma`. SQL was generated with offline `prisma migrate diff` from a saved pre-cart schema, then wrapped in a transaction and supplemented with a quantity CHECK. No `migrate dev`, `migrate deploy`, reset, db push or database DDL was executed.

| Model | Purpose and constraints |
| --- | --- |
| Cart | UUID database-generated ID; unique required User owner with cascading deletion; createdAt/updatedAt. One cart per customer. |
| CartItem | UUID database-generated ID; required Cart and ProductVariant FKs; unique `(cartId, variantId)`; variant index; integer quantity checked between 1 and 99; timestamps. Cart deletion cascades items; variant deletion is restricted while referenced. |
| CartMerge | Caller-generated UUID primary key, required Cart FK/index and creation timestamp. A globally single-use, durable transfer receipt. It stores no prices, email, guest identity or session token. |

The receipt is necessary for exactly-once effects after a committed merge loses its response. Using a last-merge field or expiring client flag would allow old transfers to be replayed; storing every receipt in an unbounded Cart JSON field would lose the database's global uniqueness constraint. A receipt replay under a different account returns only that account's own cart and acknowledges the batch as already consumed. It never copies or exposes the original customer's items. Retain receipts; deleting them would invalidate this guarantee. Account deletion is not implemented in this phase.

The SQL only creates these three new tables, four secondary indexes (including ownership/item uniqueness), their primary/foreign keys and the quantity CHECK, inside BEGIN/COMMIT. Existing User and ProductVariant tables acquire no new columns or data updates; Prisma only adds reverse relations in its schema. Prices remain on ProductVariant. Existing seeded USD minor-unit values are not converted or relabeled.

## Server security and concurrency

- `GET /api/cart` authorizes through the actual Better Auth database session on every request and returns the current owner's server-calculated DTO. It does not create a cart just by reading.
- `POST /api/cart` accepts strict `add`, `set`, `remove` or `merge` actions. `variantId`, integer quantity and merge metadata are the only supported input fields. `userId`, cart IDs, prices, images, SKU, currency, arbitrary extra fields, malformed UUIDs and unsafe quantities are rejected. Identity always comes from the server session.
- Both signed-in cart reads and writes also require `X-Cart-Session` to match that authenticated session's non-secret UUID. This is a stale-request precondition, never authentication or ownership authorization. A queued request from a previous login cannot target a subsequent account using its newly set cookie. The client keeps the UUID in memory only.
- Every POST, including public `POST /api/cart/preview`, requires the configured exact Origin, JSON content type and acceptable Fetch Metadata. Bodies are stream-limited to 16 KiB. Foreign/sibling-origin reads are also rejected. Responses are private/no-store and no CORS allowance is added.
- The existing persistent HMAC-keyed AuthThrottle implementation limits cart writes to 60 per customer/minute and cart POST traffic to 180 per trusted-IP/minute, or a conservative shared bucket when no trusted proxy is configured. Reads still require ownership. Missing throttle storage fails closed.
- Prisma interactive transactions use `pg_advisory_xact_lock(hashtextextended(...))` per owner, before reading current items. New carts are created lazily only for writes. A merge locks its global transfer ID first, then its owner, with consistent ordering. All writes, inventory checks and receipt creation complete in one transaction or roll back together. Unique owner/item/receipt constraints provide additional enforcement. Retryable serialization/deadlock failures are retried up to three times; other errors are sanitized.
- `ReadCommitted` ensures a waiter reads committed item quantities after acquiring its lock. Concurrent adds accumulate without lost updates; set quantity uses explicit last-committed-write semantics. No unique item can duplicate or exceed the checked mutation ceiling. These transaction-scoped locks work across application processes; there is no in-memory production lock.
- A mutation checks current product status, variant activation and inventory. It caps quantities by current stock and 99; there are at most 100 lines. Missing inventory means zero available. Unavailable guest lines are omitted during transfer with an explicit adjustment notice. Existing inactive/out-of-stock account lines remain removable. Draft/archived metadata is replaced with an unavailable label.
- Inventory is **not reserved or decremented**. Stock can change immediately after a valid mutation. Reads show requested versus fulfillable quantities and compute INR subtotals using only currently available INR units; legacy non-INR rows are unavailable and removable. Product names, images, SKU and integer prices are selected on the server; locally stored/client-submitted prices are never used.
- Prisma and database code remain server-only. The cart page is a static public shell with private client-fetched data; request-time cart queries never run during static generation. Existing auth/navigation/password/OTP/verification settings remain unchanged.

## Browser persistence and account isolation

Guest storage uses only the key `commercehub.cart.guest.v1` with this shape:

```json
{
  "version": 1,
  "id": "<random-transfer-UUID>",
  "items": [{ "variantId": "<actual-product-variant-UUID>", "quantity": 2 }],
  "pending": false
}
```

There are no names, emails, user IDs, session UUIDs, bearer tokens, product metadata or prices in that payload. Reads validate and whitelist its shape. Current display data is resolved through `/api/cart/preview`, which reveals only public active catalog data. Invalid/tampered storage cannot inject checkout amounts. Favorites remain browser-memory state.

Modern-browser Web Locks serialize guest edits and transfer attempts across tabs. The transfer snapshot is marked pending and frozen before it is sent. Its stable UUID is reused on retries, and storage is cleared only after a successful response explicitly confirms `guestConsumed`. A lost response leaves the pending snapshot intact and read-only. Retry Loading Your Bag while signed in to recover; do not edit/delete pending payloads manually. This avoids turning an ambiguously committed snapshot into a new duplicate transfer.

Navigation and storage/focus/pageshow events refresh the current cart; opening the storefront bag also refreshes current prices and stock. Auth completion broadcasts only the literal message `changed` to other tabs, without any identity or session metadata. Focus/pageshow/broadcast revalidation marks session state unconfirmed and hides private cart snapshots before the asynchronous session check finishes. Session changes hide a snapshot with a different owner/session scope. Delayed responses and queued operations are discarded across scope changes. Logout never exports an authenticated cart into guest storage; another customer sees only their own bag. A signed-in customer's ordinary cart still works if localStorage is disabled and there is no readable guest bag to transfer.

Guest persistence requires site storage, and shared-tab safe guest updates/transfer require Web Locks (available in current mainstream browsers on HTTPS/localhost). If unavailable, the UI gives an explicit error rather than claiming persistence or using an unsafe cross-tab merge. Local storage can always be cleared by the browser/user; guest persistence is device/browser-local, not a server account backup.

## UI

The original responsive bag dialog shares `CartContents` with `/cart`. Both show names/images/variant/SKU, editable quantities, remove controls, INR subtotals and unavailable legacy rows, stock changes, loading/errors, transfer adjustments and retry. Native dialog focus trapping/escape behavior is retained. Add controls wait for cart/session initialization. [Phase 6A](checkout-orders.md) adds a review-checkout link for pending orders; payment and fulfillment remain unavailable. Filters, sorting, favorites and quick views still use the existing catalog implementation.

## Automated checks

```powershell
npm.cmd run db:validate
npm.cmd run test:cart
npm.cmd run test:cart:production
npm.cmd run test:auth
npm.cmd run test:auth:production
npm.cmd run test:catalog
npm.cmd run lint
npm.cmd run typecheck
npm.cmd run build
# With a local server already running:
node --import tsx scripts/test-cart-browser.mjs http://localhost:3000
node scripts/test-auth-browser.mjs http://localhost:3000
```

Cart tests use isolated transactional memory storage and real installed Better Auth memory sessions, never Neon. They cover guest persistence/tampering, add/set/remove, current prices and stock, inactive items, mixed currencies, line limits, rollback, merge idempotency, concurrent updates, different-account replay, strict input limits, CSRF, unauthorized access, session-switch guards, throttling, unavailable tables and logout/login persistence. The production command repeats the same suite under NODE_ENV=production.

The Chrome test uses the actual app UI and cart HTTP/service logic with intercepted auth/cart endpoints and an isolated memory store. Only storefront catalog rendering can read the existing public catalog. No cart/auth POST reaches Neon, and no mail is sent. It checks desktop/mobile layout, actual Add/quantity/remove UI, reload persistence, a lost reply after merge commit, exactly-once retry, owner/session changes, stock changes and localStorage contents. Fixture-only screenshots go to ignored `.local/cart-qa/`. The existing auth browser test also intercepts cart APIs so it cannot change live records.

These checks do **not** prove live PostgreSQL lock/FK/migration behavior or an end-to-end Neon cart round trip. Applying even a test migration to the existing development database was deliberately not performed. Review and then validate the SQL/transaction behavior in a separately approved disposable PostgreSQL database before considering activation.

## Review before applying anything

1. Review the complete SQL, quantity CHECK, one-cart/item uniqueness, receipt retention and deletion semantics. Confirm `gen_random_uuid`, `hashtextextended`, transaction advisory locks and the existing User/ProductVariant UUID keys on the approved PostgreSQL target.
2. Confirm the target database, schema and migration history independently. Review backup/recovery and the hosted connection/pool's transaction behavior. Do not apply against a production or existing Neon environment as part of this task.
3. Approve an isolated PostgreSQL acceptance environment. In that disposable environment only, validate migrations and concurrent multi-connection adds/sets/identical transfers, cross-owner replay, rollback, stock changes and FK constraints. Do not reuse or alter live customer/catalog rows for tests.
4. Once separately approved and activated, manually add items as guest, reload, sign in through password and OTP, inspect the merged bag, reload, log out, sign in as a second user and verify isolation. Sign back into the first account on another browser/device. Repeat at 390px and desktop widths. Exercise out-of-stock lines and interrupted transfer retries. A missing cart migration must always produce an honest retryable unavailable state.

## Exact files changed for Phase 5

- `prisma/schema.prisma`
- `prisma/migrations/20261117020000_persistent_cart/migration.sql`
- `src/types/cart.ts`
- `src/lib/cart/policy.ts`
- `src/lib/cart/mapper.ts`
- `src/lib/cart/service.ts`
- `src/lib/cart/prisma-store.ts`
- `src/lib/cart/http.ts`
- `src/lib/cart/server.ts`
- `src/lib/cart/guest.ts`
- `src/lib/cart/test-store.ts`
- `src/lib/cart/cart.test.ts`
- `src/app/api/cart/route.ts`
- `src/app/api/cart/preview/route.ts`
- `src/app/cart/page.tsx`
- `src/app/layout.tsx`
- `src/app/globals.css`
- `src/components/cart-provider.tsx`
- `src/components/cart-contents.tsx`
- `src/components/customer-session.tsx`
- `src/components/browsing-session.tsx`
- `src/components/storefront.tsx`
- `src/components/product-card.tsx`
- `scripts/test-cart-production.mjs`
- `scripts/test-cart-browser.mjs`
- `scripts/test-auth-browser.mjs`
- `package.json` (test commands only; no dependencies/lockfile changes)
- `README.md`
- `docs/authentication.md`
- `docs/persistent-cart.md`

Pre-existing uncommitted auth/OTP/email work is preserved. No real environment file, prior migration, credential, customer/catalog record, payment or authentication provider was changed.
