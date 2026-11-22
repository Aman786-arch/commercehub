# CommerceHub

New commerce uses INR integer paise. Historical USD orders remain unchanged; existing USD catalog prices are never converted. See [INR pricing and rollout](docs/database.md#inr-only-commerce-cutover) before seeding or enabling payments. Both payment flags remain disabled.

For controlled stock allocation in the isolated test database, see [INR demo provisioning](docs/inr-demo-provisioning.md). The separate allocator grants 20 synthetic units only to fresh canonical INR variants on the pinned isolated target.

For the payments-disabled public portfolio, follow [Vercel production preparation](docs/vercel-portfolio-deployment.md). It requires a separate guarded production database, reviewed INR display prices and zero sellable stock; test/demo provisioning is never a production deployment step.

A responsive, editorial-style demo storefront built with the existing Next.js App Router, TypeScript, and Tailwind CSS configuration.

Authentication now includes verified-customer passwordless email codes and refreshed navigation/session UX. See [the flow, security decisions and manual test guide](docs/auth-navigation-and-otp-login.md).

## Run locally

```sh
npm run dev
```

Open http://localhost:3000. On Windows PowerShell with restricted script execution, use `npm.cmd` and `npx.cmd`.

## Checks

```sh
npm run lint
npm run db:validate
npm run test:catalog
npm run test:auth
npm run test:auth:production
npm run test:orders
npm run test:orders:production
npm run typecheck
npm run build
```

## Structure

- `src/app/page.tsx`: server-rendered storefront entry, with request-time catalog loading behind Suspense.
- `src/app/layout.tsx`: application shell, existing Geist fonts, and CommerceHub metadata.
- `src/app/globals.css`: responsive visual system, interaction states, and reduced-motion support.
- `src/components/storefront.tsx`: catalog filtering, sorting, favorites, product details, and persistent shopping bag UI.
- `src/components/header.tsx`, `hero.tsx`, `product-card.tsx`, and `footer.tsx`: reusable storefront sections.
- `src/components/brand.tsx`, `icon.tsx`, and `modal.tsx`: shared branding, dependency-free icons, and native accessible dialogs.
- `src/types/catalog.ts`: serializable catalog DTOs shared by server and client.
- `src/lib/server/catalog.ts`: server-only, read-only PostgreSQL catalog queries.
- `src/lib/catalog-mapper.ts`, `catalog.ts`: mapping, currency formatting, filtering, and sorting.
- `src/data/products.ts`: original seed source; never imported by storefront components.
- `public/images/`: locally stored lifestyle and product photography from Unsplash. See `public/images/README.md` for sources.

## Demo scope

Catalog data loads from PostgreSQL on the server. Search, category filters, sorting, favorites, product quick views, and bag quantity controls work in the browser using serializable DTOs. Favorites stay in memory. Guest bags persist only variant references and quantities in browser storage; account bags use server-owned PostgreSQL records after the reviewed Phase 5 migration is applied. Prices and availability are rechecked on the server, preserving each currency. Stock is not reserved. See [persistent cart setup, migration review and tests](docs/persistent-cart.md). Multiple active variants can be chosen in quick views.

The development catalog was seeded with illustrative products; photos may show third-party branding. Only `ACTIVE` products with active variants are public. Customer registration, login, logout and protected account pages are implemented. Phase 6A adds authenticated checkout, saved addresses, pending-order snapshots, cancellation and protected order history/detail pages; its additive migration is generated but not applied. Shipping/tax are explicit zero-cost previews, not launch-ready calculations. No payments, stock deductions or purchased-cart cleanup occur. See [checkout and order setup, migration review and risks](docs/checkout-orders.md). Payment integrations, fulfillment and tracking remain unimplemented.

## Customer authentication

See [the authentication guide](docs/authentication.md) for security decisions, migration review, configuration, and tests. Better Auth uses Prisma-backed sessions and Argon2id password hashing. `/login`, `/register`, `/account`, and `/verify-email` match the existing storefront style. Six-digit email verification uses the existing Verification model, a five-minute expiry, single-use codes, and persistent send/check limits. [The email verification guide](docs/email-verification.md) gives exact local private-mailbox steps and production SMTP configuration. No new OTP migration is needed; no migration is applied or real secret changed by this feature. Password recovery remains a future phase.

## Database foundation

See [the database setup guide](docs/database.md) for models, environment variables, and development setup. The storefront requires `commercehub_dev/public` at request time; unavailable connections and empty catalogs show explicit states, with no mock fallback. Production builds do not query PostgreSQL and can run without credentials. Prices use stored currency and integer minor units; the seeded products remain USD even though the schema default is INR. `npm run db:seed` and read-only `npm run db:verify` target only `commercehub_dev` and never reset stock or delete existing data. Run `npm run db:test-seed` for seed safety tests and `npm run db:verify-storefront -- http://localhost:3000` against a running development server to match all eight seeded rows to server DTOs and HTML.
