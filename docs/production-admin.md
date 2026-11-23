# Storefront administration and launch gates

The existing storefront and Better Auth accounts use `commercehub_production`.
The Railway review frontend is restricted to `/demo` and its enumerated APIs;
its backend and synthetic customer catalogs use `commercehub_demo`. These remain
separate. An admin route on the review hostname must continue to return 404.

## Implemented

`/admin` reuses the current authenticated customer session and verifies email
and a database staff membership. `/api/admin/*` checks membership on every read
and again inside each write transaction. No signup path assigns staff access.
Every request also requires that an explicitly provisioned, verified OWNER exists;
enabling the feature flag alone cannot open administration.
OWNER has all admin capabilities, CATALOG manages catalog and inventory,
OPERATIONS reads orders/customers and fulfills verified paid orders, and SUPPORT
has read-only order/customer access. Only OWNER reads the full activity trail.

The dashboard uses database counts, low-stock variants and recent orders. Revenue
requires a sealed PAID/FULFILLED order, verified capture, matching payment attempt,
amount, currency and payment reference, and committed inventory. Historical USD
revenue is shown separately, without conversion.

Catalog editing supports categories, publication, INR variants/SKUs and ordered
local product images with alternative text. Images must exist under the deployed
`public/images` directory; this does not claim to provide an upload/storage service.
New variants have zero stock. Referenced variants cannot be removed, and historical
non-INR variants cannot be repriced through this editor. Product/order snapshots
are not rewritten. Changes use optimistic concurrency checks.

Stock adjustments are signed integer deltas with a reason, expected current stock,
row locks and an immutable audit entry in the same transaction. An operation ID
is reused after an uncertain response; conflicting reuse is rejected. A staff
account/session switch rejects a delayed mutation. Order management only supports
PAID -> FULFILLED after checking captured evidence; it does not change payment
attempts, order items, money or inventory commitments.

## Production activation — not applied by the application

1. Review the exact hashes from:

   ```text
   node --conditions=react-server --import tsx scripts/admin-readiness.ts --plan
   ```

   `prisma/production-admin/001_admin.sql` creates production-only membership/audit
   tables and the append-only audit guard. `002_permissions.sql` grants the existing
   restricted runtime role catalog mutation and fulfillment-column permissions.
   Both SQL files reject a database other than `commercehub_production` and a role
   other than `commercehub_schema_owner`. They must never be put in the shared
   five-migration/demo chain. Existing SQL fingerprints and Prisma models are unchanged.

2. After explicit approval, have the schema operator apply those two files using
   the existing verified-TLS production schema connection. No owner credential
   belongs in the application environment. They contain no order, inventory or
   payment data updates. They intentionally reject a second application rather
   than conceal unexpected preexisting objects.

3. Choose an existing, verified real customer account to be the first OWNER.
   From an existing protected production runtime profile, use this read-only lookup:

   ```text
   node --conditions=react-server --import tsx scripts/admin-readiness.ts --find-owner
   ```

   It returns masked verified candidates and requires an explicit selection. An
   optional customer UUID argument narrows the lookup. It neither enables admin
   nor assigns a role. When no authorized production connection is available,
   report UNCONFIGURED and do not fall back to development/demo customer records.

   A schema operator must insert its exact UUID into `AdminMembership` only after
   verifying that identity. Do not grant the first signup, a client-provided role,
   an email-domain match, a demo identity or the deployment operator implicitly.
   Role provisioning/revocation is deliberately outside the customer-facing API.

4. Configure `COMMERCEHUB_ADMIN_ENABLED=true` only on the production storefront
   service already connected to `commercehub_production`. Preserve both payment
   flags as `false`, all existing TLS/role/origin guards and the existing auth setup.
   The other required names are the existing `DATABASE_URL`,
   `COMMERCEHUB_PRODUCTION_DATABASE_HOST`, `COMMERCEHUB_CATALOG_APPROVAL`,
   `BETTER_AUTH_URL` and `BETTER_AUTH_SECRET` plus the current email configuration.
   Do not copy them into the Railway demo frontend/backend.

5. From that protected operator environment, run:

   ```text
   node --conditions=react-server --import tsx scripts/admin-readiness.ts --check-schema
   ```

   This uses the existing physical identity/TLS guard and a READ ONLY transaction;
   it checks table presence, append-only audit protection, permissions and an
   existing verified OWNER. It prints fixed status fields, never credentials/PII.
   `--check-config` checks configuration without connecting. Missing configuration
   is UNCONFIGURED, not a successful database check.

6. Deploy the reviewed commit to the existing production storefront target and
   verify the real role matrix, catalog publication and concurrent stock changes
   on authorized records. Before activation, `/admin` shows unavailable and admin
   APIs fail closed; no mock metrics or local authority fallback is used.

When enabled, new public catalog prices must match the immutable admin publication
snapshot as well as the current active variant. The original fixed catalog price
approval continues when administration is disabled. Portfolio stock masking and
disabled real checkout/payment policy remain in force in both cases.

## Remaining launch boundaries

This is a prepared admin implementation, not a claim of live database acceptance.
Production extension application, verified staff provisioning, runtime permission
checks and authorized browser acceptance are required before enabling it. The two
existing Railway demo services cannot host the production admin without changing
their deliberate isolation; no such change is included.

The full production storefront still runs under portfolio purchase/fulfillment
restrictions. Real purchasing, supported shipping/returns/contact policies, hosted
email/password-recovery readiness and independently correlated Razorpay webhook
delivery evidence are separate launch gates. Do not enable live payments or
change those policies merely to make this feature appear live-ready.
