# One controlled OWNER Live payment — pending approval

Current checkpoint: real-money integration remains the objective. The ₹2 product
is approved for preparation only. GST status/rate/tax inclusion and real pickup
are unconfirmed, so the proposed ₹2 payable total remains conditional. No sale,
tax exemption or fulfillment arrangement is inferred. Live credentials and the
deployed closed gate are retained. See the current business/permission decision
checklist in `production-payments.md`; do not activate from this proposal alone.

The verified merchant reports KYC/website approved, agreement accepted, automatic
capture, and UPI/cards/netbanking/wallets/EMI enabled. The Live webhook is enabled
according to the merchant's latest confirmation. Delivery and Live settlement
remain unverified. Retain these user-confirmed results; do not repeat credential entry
or merchant authentication. Public purchasing remains disabled.

## Current proposal, not payment authorization

Read-only production inspection on 24 November 2026 found:

| Field | Proposed test |
| --- | --- |
| Product | Studio Wireless Headphones |
| SKU | `CH-INR-V1-AUDIO-01-DEFAULT` |
| Variant | `0018b2bb-daab-4958-8f1b-734b9ed1fb26` |
| Quantity | 1 |
| Current catalog unit price | ₹2.00 / 200 paise |
| Shipping proposal | ₹0.00, owner collection, merchant approval required |
| Tax proposal | Confirm tax inclusion, lawful no-GST collection or genuine exemption; approval required |
| Additional tax | ₹0.00 only under that approved treatment |
| Proposed checkout total | ₹2.00 / 200 paise, conditional on those approvals |
| Inventory baseline | 5; expected 4 after exactly one verified settlement |

This is an existing production catalog entry, not a fabricated test SKU. The
merchant must confirm the entry represents the intended genuine product and that
the current nominal price and tax treatment are valid. We have not repriced it.
Zishan Robo currently reads DRAFT at ₹120,000 with 60 units; it is not the proposed
test. Catalog data changed between read-only snapshots; always recheck the
approved SKU, exact price and stock immediately before the charge.

The implementation supports tax-inclusive pricing, confirmed lawful no-GST
collection or an explicitly approved exemption, with zero additional tax.
It does not silently assume no tax liability
or invent a GST rate. Exclusive-tax or unapproved shipping policies remain a
blocker and must be implemented/approved before testing.

## Deployed gate and authorization contract

OWNER page: `/admin/live-payment-test`. All `/api/owner-live-test/*` endpoints
resolve the real authenticated customer and verify the existing OWNER membership
and verified email on the server. No account receives a role through this flow.
Ordinary customers are denied before test data, rate-limit writes or provider
calls. Origin/CSRF, bounded JSON and strict field checks remain enforced.

Both global payment flags stay `false`; the existing staged mode and Sensitive
Live credentials stay unchanged. Dedicated controlled credentials are passed only
through trusted server functions; the ordinary gateway/API remains disabled.
The same existing order creation, Razorpay adapter, signature verification,
provider capture validation, durable capture journal and atomic settlement are
reused. This is not another payment system or another database.

No controlled approval or enable flag is installed by this preparation. Future
operator activation requires **separate explicit approval** for the product,
amount, shipping/tax treatment, permission grants and actual transaction. Then
configure `COMMERCEHUB_OWNER_LIVE_TEST_APPROVAL` as a strict JSON object containing
only `approvalId` (fresh UUID), `ownerId` (the existing explicitly authorized
verified OWNER), `variantId`, `sku`, `unitPriceMinor`, `shippingMinor`, `taxMinor`,
`totalMinor`, `taxPolicy` (`included`, actually established `merchant-approved-exempt`,
or `unregistered-no-gst-collected` after eligibility is confirmed),
`shippingPolicy` (`owner-collection` or `merchant-fixed`), and an ISO `expiresAt`.
The initiation window may be at most 24 hours. Set
`COMMERCEHUB_OWNER_LIVE_TEST_ENABLED=true` only for that approved window. Do not
change either public/global payment flag or the staged mode.

Only one item of the pinned SKU is quoted. The server replaces any browser
idempotency key with the approval UUID. Existing unique owner/idempotency and
one-attempt-per-order constraints prevent creating a fresh charge on retry.
Changing contact details after an uncertain order response can yield a conflict;
reload the page to recover the original approved order instead. Saved addresses
are read, but this flow does not save a new address to the customer profile.

New initiation requires an enabled, unexpired approval and current OWNER access;
order creation and payment reservation recheck OWNER membership in their write
transactions. Prices/publication/stock and the one-unit INR snapshot are checked.
Verification, recovery and webhooks are limited to that approval's persisted
OWNER/order/SKU/amount/currency snapshots. The approval must be retained after
expiry or purchase disablement so recovery/capture settlement can continue.
Do not replace approval scope or credentials while payment evidence is pending.

## Database permissions and safety

Current read-only privilege checks confirm that order/item INSERT and
PaymentAttempt INSERT/UPDATE are absent. No grants were applied. The reviewed
additive proposal is `prisma/production-payments/001_permissions.review.sql`.
An explicitly authorized operator must verify target identity, TLS, the existing
migration/constraint/trigger fingerprints and this exact plan before applying it.
Do not use the original empty-database migration/provisioning workflow.
OWNER/admin privileges do not change. No record mutation is needed to deploy the
closed capability. The application checks required grants before any test order
or provider initialization and fails closed if they are missing.

Existing order locks, stable inventory locks, guarded decrement and unique
provider mappings remain intact. Signature/capture evidence must match the
immutable stored order. A callback alone never marks an order PAID. Duplicate
events return the existing settlement without another deduction. Cancelled,
expired, conflicting or insufficient-stock captures enter existing reconciliation
handling instead of inventing fulfillment. Admin fulfillment still requires
verified captured evidence and an inventory commitment.

## Authorized test sequence — do not execute during preparation

1. Obtain explicit approval for the one transaction and its final breakdown,
   permission grants and narrow test enablement. Recheck the SKU/stock baseline.
2. Apply only the approved additive runtime grants after physical/schema checks.
   Configure the pinned approval/short window and redeploy; public flags stay
   false. Sign in as the existing verified OWNER, open the page and check its
   actual approval and permission status. Do not manufacture an OWNER session.
3. In Razorpay **Live Mode**, Accounts & Settings → Website and app settings →
   Webhooks, select the already-created receiver for
   `https://commercehub-aman.vercel.app/api/payments/webhook`. Verify the same
   separate signing secret and only `payment.captured`; change its status to
   Enabled and save. Leave the Test Mode webhook unchanged. Do not send a replay.
4. On the OWNER page review the exact INR quote, real Indian contact/address and
   approved collection/shipping terms. Create the single pending order, then use
   Razorpay once with the approved real payment method. UPI is the proposed
   method, subject to this merchant/method accepting the exact amount. No second
   attempt/order should be created after an uncertain result; use recovery.
5. Collect authoritative provider CAPTURED/INR/200-paise evidence and stored
   provider-order mapping, valid signatures, one PAID settlement, stock 5 → 4,
   and authentic `payment.captured` delivery HTTP 200. A PAID receipt alone does
   not establish webhook delivery. If interrupted, reload the same page and use
   Check payment status. No replay or second charge is required.
6. Disable new controlled initiation after verification. Retain the approval,
   credentials and valid webhook/recovery paths while any capture is pending.

## Refund and charges — separate financial authorization required

If a refund is approved, select the exact CAPTURED payment under Razorpay Live
Transactions → Payments → Refund. Review the ₹2.00 full amount; choose **Normal**
refund (leave instant refund unchecked), review the provider's balance/fee
information and confirm only after authorization. Record the provider refund
reference/status against the original evidence; do not alter paid order snapshots
or manually restore inventory. This repository has no complete refund ledger or
automatic refund-to-inventory workflow, so a provider refund does not mean the
CommerceHub order/stock has been reversed.

Razorpay documents no extra Normal-refund processing fee; original transaction
fees and GST are not returned to the merchant. Instant refunds may add fees.
The actual transaction charge depends on the merchant's agreement/method and
rounding and is not independently available here. Do not promise a zero-cost
test, infer a precise fee from public pricing, or perform a top-up automatically.
References: [normal refunds](https://github.com/razorpay/markdown-docs/blob/master/payments/refunds/normal.md),
[issuing refunds](https://razorpay.com/docs/payments/refunds/issue/).

## Rollback / stop procedure

Before any real order/payment: leave test approval and enable flag absent and
keep both public flags false. Roll the Vercel alias back to the prior staged
deployment if needed; credentials, Test Mode, DB records and grants stay intact.

Once a real provider order may exist: set only the controlled enable flag false
and redeploy to stop new order/charge initiation. Keep the original approval,
credentials, current settlement-capable code and enabled webhook until captures
and reconciliation are complete. Do not roll back to code that cannot settle the
controlled order, disable its webhook prematurely, delete attempts, change stock,
reverse grants while funds are in flight, or recreate an uncertain charge.
Any refund and subsequent inventory/accounting treatment require separate
authorization and an auditable implementation. Code rollback is not a refund.
