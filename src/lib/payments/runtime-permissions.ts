import "server-only";
import { Prisma, type PrismaClient } from "@/generated/prisma/client";
import { getPrisma } from "../prisma";

/** Fields emitted by the existing Prisma create/settlement paths; never amounts or ownership on UPDATE. */
export const paymentRuntimeColumns = [
  { table: "Order", privilege: "INSERT", columns: ["id", "userId", "idempotencyKey", "requestHash", "quoteHash", "activeCheckoutKey", "status", "currency", "subtotalMinor", "shippingMinor", "taxMinor", "totalMinor", "pricingPolicyVersion", "contactEmail", "contactPhone", "shippingSnapshot", "addressId", "expiresAt", "createdAt", "updatedAt"] },
  { table: "OrderItem", privilege: "INSERT", columns: ["id", "orderId", "variantId", "productId", "productName", "productSlug", "variantName", "sku", "imageUrl", "imageAlt", "quantity", "unitPriceMinor", "currency", "lineTotalMinor", "createdAt"] },
  { table: "PaymentAttempt", privilege: "INSERT", columns: ["id", "orderId", "amountMinor", "currency", "status", "createdAt", "updatedAt"] },
  { table: "PaymentAttempt", privilege: "UPDATE", columns: ["gatewayOrderId", "gatewayPaymentId", "status", "verifiedAt", "updatedAt"] },
  { table: "Inventory", privilege: "UPDATE", columns: ["quantity", "updatedAt"] },
] as const;

export async function paymentRuntimeReady(db: Pick<PrismaClient, "$queryRaw"> = getPrisma()) {
  const checks = paymentRuntimeColumns.flatMap(g => g.columns.map(c => Prisma.sql`(${`public."${g.table}"`}, ${c}, ${g.privilege})`));
  const [row] = await db.$queryRaw<{ ready: boolean }[]>(Prisma.sql`SELECT bool_and(has_column_privilege(current_user, r.tab, r.col, r.privilege)) AS ready FROM (VALUES ${Prisma.join(checks)}) AS r(tab,col,privilege)`);
  return row?.ready === true;
}
