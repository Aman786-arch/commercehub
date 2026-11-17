# CommerceHub

A responsive, editorial-style demo storefront built with the existing Next.js App Router, TypeScript, and Tailwind CSS configuration.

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
npm run typecheck
npm run build
```

## Structure

- `src/app/page.tsx`: server-rendered storefront entry, with request-time catalog loading behind Suspense.
- `src/app/layout.tsx`: application shell, existing Geist fonts, and CommerceHub metadata.
- `src/app/globals.css`: responsive visual system, interaction states, and reduced-motion support.
- `src/components/storefront.tsx`: catalog filtering, sorting, favorites, product details, and session-only shopping bag.
- `src/components/header.tsx`, `hero.tsx`, `product-card.tsx`, and `footer.tsx`: reusable storefront sections.
- `src/components/brand.tsx`, `icon.tsx`, and `modal.tsx`: shared branding, dependency-free icons, and native accessible dialogs.
- `src/types/catalog.ts`: serializable catalog DTOs shared by server and client.
- `src/lib/server/catalog.ts`: server-only, read-only PostgreSQL catalog queries.
- `src/lib/catalog-mapper.ts`, `catalog.ts`: mapping, currency formatting, filtering, and sorting.
- `src/data/products.ts`: original seed source; never imported by storefront components.
- `public/images/`: locally stored lifestyle and product photography from Unsplash. See `public/images/README.md` for sources.

## Demo scope

Catalog data loads from PostgreSQL on the server. Search, category filters, sorting, favorites, product quick views, and bag quantity controls work in the browser using serializable DTOs. Search matches product names, brands, categories, and descriptions. Bag and favorites use in-memory state and reset on refresh. The bag tracks actual variants and respects snapshot availability; it does not reserve stock. Multiple active variants can be chosen in quick views.

The development catalog was seeded with illustrative products; photos may show third-party branding. Only `ACTIVE` products with active variants are public. Customer registration, login, logout, and protected account pages are implemented; activation requires the reviewed auth migration and owner-configured secrets. Payment integrations, tracking, and checkout remain unimplemented.

## Customer authentication

See [the authentication guide](docs/authentication.md) for security decisions, migration review, configuration, tests, and the next email-verification/OTP/recovery phase. Better Auth uses Prisma-backed sessions and Argon2id password hashing. `/login`, `/register`, and `/account` match the existing storefront style. The Account navigation now leads to the protected account area. The generated authentication migration is **unapplied**, and no real secret has been created or changed. Auth fails closed until it is configured; the existing catalog remains independent.

## Database foundation

See [the database setup guide](docs/database.md) for models, environment variables, and development setup. The storefront requires `commercehub_dev/public` at request time; unavailable connections and empty catalogs show explicit states, with no mock fallback. Production builds do not query PostgreSQL and can run without credentials. Prices use stored currency and integer minor units; the seeded products remain USD even though the schema default is INR. `npm run db:seed` and read-only `npm run db:verify` target only `commercehub_dev` and never reset stock or delete existing data. Run `npm run db:test-seed` for seed safety tests and `npm run db:verify-storefront -- http://localhost:3000` against a running development server to match all eight seeded rows to server DTOs and HTML.
