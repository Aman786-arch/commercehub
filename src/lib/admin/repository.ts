import "server-only";
import { createHash } from "node:crypto";
import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import { getPrisma } from "@/lib/prisma";
import { AdminError, nextCatalogRevision, requireAdmin, type AdminAction, type AdminActor, type AdminRole, type listQuery, type productInput, type inventoryInput } from "./policy";

type Tx = Prisma.TransactionClient;
type Filters = ReturnType<typeof listQuery>;
const productFields = { id: true, name: true, slug: true, brand: true, description: true, categoryId: true, status: true, updatedAt: true,
  images: { orderBy: { position: "asc" as const }, select: { url: true, altText: true, position: true } },
  variants: { orderBy: { sku: "asc" as const }, select: { id: true, sku: true, name: true, currency: true, priceMinor: true, compareAtPriceMinor: true, isActive: true, inventory: { select: { quantity: true } } } } } satisfies Prisma.ProductSelect;
const orderFields = { id: true, userId: true, status: true, currency: true, totalMinor: true, createdAt: true, contactEmail: true, paymentVerifiedAt: true, inventoryCommittedAt: true, fulfilledAt: true, version: true } satisfies Prisma.OrderSelect;
const catalogScope = { NOT: { slug: { startsWith: "demo-" } } };
const page = <T>(items: T[], total: number, f: Filters) => ({ items, total, page: f.page, pageSize: f.take });

/** The current Better Auth user is resolved by the server. Membership is checked in every transaction. */
export class AdminRepository {
  constructor(private database: () => PrismaClient = getPrisma, private databaseName = "commercehub_production") {}
  private async actor(tx: Tx, userId: string, action: AdminAction): Promise<AdminActor> {
    const [identity] = await tx.$queryRaw<{ name: string }[]>`SELECT current_database() AS name`;
    if (identity?.name !== this.databaseName || !["commercehub_production", "commercehub_dev"].includes(identity.name)) throw new AdminError("Storefront database rejected.", 503);
    const rows = await tx.$queryRaw<{ role: AdminRole; ownerVerified: boolean }[]>`SELECT m.role,
      EXISTS(SELECT 1 FROM public."AdminMembership" owner JOIN public."User" u ON u.id=owner."userId" WHERE owner.role='OWNER' AND u."emailVerified"=true) AS "ownerVerified"
      FROM public."AdminMembership" m WHERE m."userId" = ${userId}::uuid`;
    if (rows[0]?.ownerVerified !== true) throw new AdminError("A verified OWNER assignment is required before administration can open.", 403);
    const actor = { id: userId, role: rows[0]?.role };
    if (!actor.role) throw new AdminError("Staff access required.", 403);
    requireAdmin(actor, action);
    return actor;
  }
  async read<T>(userId: string, action: AdminAction, work: (tx: Tx, actor: AdminActor) => Promise<T>) {
    return this.database().$transaction(async tx => {
      await tx.$executeRaw`SET TRANSACTION READ ONLY`;
      return work(tx, await this.actor(tx, userId, action));
    }, { isolationLevel: "RepeatableRead", timeout: 15000 });
  }
  private async write(userId: string, permission: AdminAction, action: string, operationId: string, resourceId: string, payload: unknown,
    work: (tx: Tx) => Promise<{ before: unknown; after: unknown; result: Record<string, unknown> }>) {
    const hash = createHash("sha256").update(JSON.stringify({ action, resourceId, payload })).digest("hex");
    return this.database().$transaction(async tx => {
      await this.actor(tx, userId, permission);
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${userId + ":" + operationId}, 0))::text`;
      const [prior] = await tx.$queryRaw<{ requestHash: string; result: Record<string, unknown> }[]>`SELECT "requestHash", result FROM public."AdminAudit" WHERE "actorId" = ${userId}::uuid AND "operationId" = ${operationId}::uuid`;
      if (prior) { if (prior.requestHash !== hash) throw new AdminError("This operation was already used for different changes.", 409); return prior.result; }
      const change = await work(tx);
      await tx.$executeRaw`INSERT INTO public."AdminAudit" ("actorId", "operationId", action, "resourceId", "requestHash", before, after, result)
        VALUES (${userId}::uuid, ${operationId}::uuid, ${action}, ${resourceId}::uuid, ${hash}, ${JSON.stringify(change.before)}::jsonb, ${JSON.stringify(change.after)}::jsonb, ${JSON.stringify(change.result)}::jsonb)`;
      return change.result;
    }, { isolationLevel: "ReadCommitted", timeout: 20000 });
  }
  session(userId: string) { return this.read(userId, "overview", async (_tx, actor) => ({ role: actor.role })); }
  overview(userId: string) {
    return this.read(userId, "overview", async (tx, actor) => {
      const [totalProducts, activeProducts, totalOrders, statuses, revenue, lowStock, recentOrders] = await Promise.all([
        tx.product.count({ where: catalogScope }), tx.product.count({ where: { ...catalogScope, status: "ACTIVE" } }), tx.order.count(),
        tx.order.groupBy({ by: ["status"], _count: { _all: true } }),
        tx.$queryRaw<{ currency: string; minor: string; count: string }[]>`SELECT o.currency, SUM(o."totalMinor")::text AS minor, COUNT(*)::text AS count FROM public."Order" o
          JOIN public."PaymentAttempt" p ON p."orderId"=o.id WHERE o.status IN ('PAID','FULFILLED') AND o."snapshotSealed"=true
          AND o."paymentReference" IS NOT NULL AND o."paymentVerifiedAt" IS NOT NULL AND o."inventoryCommittedAt" IS NOT NULL
          AND p.status='CAPTURED' AND p."verifiedAt" IS NOT NULL AND p."gatewayPaymentId"=o."paymentReference" AND p."amountMinor"=o."totalMinor" AND p.currency=o.currency GROUP BY o.currency ORDER BY o.currency`,
        tx.inventory.findMany({ where: { quantity: { lte: 5 }, variant: { isActive: true, product: { ...catalogScope, status: "ACTIVE" } } }, orderBy: [{ quantity: "asc" }, { id: "asc" }], take: 12, select: { quantity: true, variant: { select: { id: true, sku: true, name: true, product: { select: { name: true } } } } } }),
        ["OWNER", "OPERATIONS", "SUPPORT"].includes(actor.role) ? tx.order.findMany({ orderBy: [{ createdAt: "desc" }, { id: "asc" }], take: 8, select: orderFields }) : Promise.resolve([]),
      ]);
      return { totalProducts, activeProducts, totalOrders, orderStatuses: statuses.map(s => ({ status: s.status, count: s._count._all })), revenue,
        lowStock: lowStock.map(i => ({ id: i.variant.id, sku: i.variant.sku, name: i.variant.name, quantity: i.quantity, product: i.variant.product.name })), recentOrders };
    });
  }
  products(userId: string, f: Filters) {
    if (f.status && !["DRAFT", "ACTIVE", "ARCHIVED"].includes(f.status)) throw new AdminError("Invalid product status.");
    const where: Prisma.ProductWhereInput = { ...catalogScope, ...(f.status ? { status: f.status as "DRAFT" | "ACTIVE" | "ARCHIVED" } : {}), ...(f.q ? { OR: [{ name: { contains: f.q, mode: "insensitive" } }, { slug: { contains: f.q, mode: "insensitive" } }, { variants: { some: { sku: { contains: f.q, mode: "insensitive" } } } }] } : {}) };
    return this.read(userId, "products", async tx => page(await tx.product.findMany({ where, select: productFields, orderBy: [{ updatedAt: "desc" }, { id: "asc" }], take: f.take, skip: f.skip }), await tx.product.count({ where }), f));
  }
  categories(userId: string, f: Filters) {
    const where = { NOT: { slug: { startsWith: "demo-" } }, ...(f.q ? { name: { contains: f.q, mode: "insensitive" as const } } : {}) };
    return this.read(userId, "products", async tx => page(await tx.category.findMany({ where, orderBy: [{ name: "asc" }, { id: "asc" }], take: f.take, skip: f.skip, select: { id: true, name: true, slug: true, description: true, updatedAt: true } }), await tx.category.count({ where }), f));
  }
  product(userId: string, productId: string) { return this.read(userId, "products", async tx => { const row = await tx.product.findFirst({ where: { id: productId, ...catalogScope }, select: productFields }); if (!row) throw new AdminError("Product not found.", 404); return row; }); }
  saveProduct(userId: string, productId: string, input: ReturnType<typeof productInput>, create: boolean) {
    return this.write(userId, "catalog-write", create ? "PRODUCT_CREATED" : "PRODUCT_UPDATED", input.operationId, productId, input, async tx => {
      await tx.$queryRaw`SELECT id FROM public."Product" WHERE id=${productId}::uuid FOR UPDATE`;
      const before = await tx.product.findFirst({ where: { id: productId, ...catalogScope }, select: productFields });
      if (create ? !!before : !before) throw new AdminError("Product not found or already exists.", 409);
      if (!create && (!input.updatedAt || before!.updatedAt.getTime() !== input.updatedAt.getTime())) throw new AdminError("Product changed. Refresh before saving.", 409);
      const category = await tx.category.findFirst({ where: { id: input.categoryId, NOT: { slug: { startsWith: "demo-" } } }, select: { id: true } });
      if (!category) throw new AdminError("Choose a storefront category.");
      // Preserve every referenced variant. Deactivation is explicit; deletion is never used.
      if (before && (before.variants.some(v => v.currency !== "INR") || before.variants.some(v => !input.variants.some(i => i.id === v.id)))) throw new AdminError("Historical currency variants cannot be edited; existing variants must be retained.", 409);
      if (input.variants.some(v => v.id && !before?.variants.some(i => i.id === v.id))) throw new AdminError("Variant does not belong to this product.");
      const data = { name: input.name, slug: input.slug, brand: input.brand, description: input.description, categoryId: input.categoryId, status: input.status };
      if (create) await tx.product.create({ data: { id: productId, ...data } }); else await tx.product.update({ where: { id: productId }, data: { ...data, updatedAt: nextCatalogRevision(before!.updatedAt) } });
      for (const v of input.variants) {
        const { id: variantId, ...values } = v;
        if (variantId) await tx.productVariant.update({ where: { id: variantId, productId }, data: values });
        else await tx.productVariant.create({ data: { ...values, currency: "INR", productId, inventory: { create: { quantity: 0 } } } });
      }
      await tx.productImage.deleteMany({ where: { productId } });
      if (input.images.length) await tx.productImage.createMany({ data: input.images.map((v, position) => ({ ...v, productId, position })) });
      const after = await tx.product.findUniqueOrThrow({ where: { id: productId }, select: productFields });
      return { before: before ?? {}, after, result: { id: productId } };
    });
  }
  saveCategory(userId: string, categoryId: string, input: { operationId: string; name: string; slug: string; description: string; updatedAt?: Date }, create: boolean) {
    return this.write(userId, "catalog-write", create ? "CATEGORY_CREATED" : "CATEGORY_UPDATED", input.operationId, categoryId, input, async tx => {
      await tx.$queryRaw`SELECT id FROM public."Category" WHERE id=${categoryId}::uuid FOR UPDATE`;
      const before = await tx.category.findFirst({ where: { id: categoryId, NOT: { slug: { startsWith: "demo-" } } } });
      if (create ? !!before : !before) throw new AdminError("Category not found or already exists.", 409);
      if (!create && (!input.updatedAt || before!.updatedAt.getTime() !== input.updatedAt.getTime())) throw new AdminError("Category changed. Refresh before saving.", 409);
      const data = { name: input.name, slug: input.slug, description: input.description };
      const after = create ? await tx.category.create({ data: { id: categoryId, ...data } }) : await tx.category.update({ where: { id: categoryId }, data: { ...data, updatedAt: nextCatalogRevision(before!.updatedAt) } });
      return { before: before ?? {}, after, result: { id: categoryId } };
    });
  }
  adjustInventory(userId: string, input: ReturnType<typeof inventoryInput>) {
    return this.write(userId, "inventory-write", "INVENTORY_ADJUSTED", input.operationId, input.variantId, input, async tx => {
      await tx.$queryRaw`SELECT id FROM public."Inventory" WHERE "variantId"=${input.variantId}::uuid FOR UPDATE`;
      const current = await tx.inventory.findFirst({ where: { variantId: input.variantId, variant: { currency: "INR", product: catalogScope } }, select: { id: true, quantity: true } });
      if (!current) throw new AdminError("INR storefront inventory not found.", 404);
      if (current.quantity !== input.expectedQuantity) throw new AdminError("Stock changed. Refresh and review the adjustment.", 409);
      const quantity = current.quantity + input.delta;
      if (!Number.isSafeInteger(quantity) || quantity < 0 || quantity > 2_147_483_647) throw new AdminError("Adjustment would create invalid stock.", 409);
      await tx.inventory.update({ where: { id: current.id }, data: { quantity } });
      return { before: { quantity: current.quantity }, after: { quantity, delta: input.delta, reason: input.reason }, result: { variantId: input.variantId, quantity } };
    });
  }
  orders(userId: string, f: Filters, customerId?: string) {
    if (f.status && !["PENDING_PAYMENT", "PAID", "FULFILLED", "CANCELLED"].includes(f.status)) throw new AdminError("Invalid order status.");
    const where: Prisma.OrderWhereInput = { ...(customerId ? { userId: customerId } : {}), ...(f.status ? { status: f.status as "PAID" } : {}), ...(f.from || f.to ? { createdAt: { gte: f.from, lt: f.to } } : {}), ...(f.q ? { OR: [{ contactEmail: { contains: f.q, mode: "insensitive" } }, { items: { some: { productName: { contains: f.q, mode: "insensitive" } } } }, ...(/^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(f.q) ? [{ id: f.q }] : [])] } : {}) };
    return this.read(userId, "orders", async tx => page(await tx.order.findMany({ where, select: orderFields, orderBy: [{ createdAt: "desc" }, { id: "asc" }], take: f.take, skip: f.skip }), await tx.order.count({ where }), f));
  }
  order(userId: string, orderId: string) {
    return this.read(userId, "orders", async tx => { const row = await tx.order.findUnique({ where: { id: orderId }, select: { ...orderFields, contactPhone: true, shippingSnapshot: true, items: { select: { productName: true, variantName: true, quantity: true, lineTotalMinor: true, currency: true } }, paymentAttempts: { select: { status: true, amountMinor: true, currency: true, verifiedAt: true } } } }); if (!row) throw new AdminError("Order not found.", 404); return row; });
  }
  fulfill(userId: string, orderId: string, operationId: string, expectedVersion: number) {
    return this.write(userId, "fulfill", "ORDER_FULFILLED", operationId, orderId, { expectedVersion }, async tx => {
      await tx.$queryRaw`SELECT id FROM public."Order" WHERE id=${orderId}::uuid FOR UPDATE`;
      const order = await tx.order.findUnique({ where: { id: orderId }, include: { paymentAttempts: true } });
      const p = order?.paymentAttempts[0];
      if (!order || order.version !== expectedVersion || order.status !== "PAID" || !order.snapshotSealed || !order.paymentVerifiedAt || !order.inventoryCommittedAt || !order.paymentReference || order.paymentAttempts.length !== 1 || !p?.verifiedAt || !p.gatewayOrderId || p.status !== "CAPTURED" || p.gatewayPaymentId !== order.paymentReference || p.currency !== order.currency || p.amountMinor !== order.totalMinor) throw new AdminError("Only an unchanged, capture-verified paid order may be fulfilled.", 409);
      await tx.order.update({ where: { id: orderId }, data: { status: "FULFILLED", fulfilledAt: new Date(), version: { increment: 1 } } });
      return { before: { status: "PAID", version: order.version }, after: { status: "FULFILLED", version: order.version + 1 }, result: { id: orderId, status: "FULFILLED" } };
    });
  }
  customers(userId: string, f: Filters) {
    const where: Prisma.UserWhereInput = f.q ? { OR: [{ name: { contains: f.q, mode: "insensitive" } }, { email: { contains: f.q, mode: "insensitive" } }] } : {};
    return this.read(userId, "customers", async tx => page(await tx.user.findMany({ where, orderBy: [{ createdAt: "desc" }, { id: "asc" }], take: f.take, skip: f.skip, select: { id: true, name: true, email: true, emailVerified: true, createdAt: true, _count: { select: { orders: true } } } }), await tx.user.count({ where }), f));
  }
  audit(userId: string, f: Filters) {
    return this.read(userId, "audit", async tx => {
      const items = await tx.$queryRaw`SELECT id,"actorId",action,"resourceId",before,after,"createdAt" FROM public."AdminAudit" ORDER BY "createdAt" DESC,id LIMIT ${f.take} OFFSET ${f.skip}`;
      const [count] = await tx.$queryRaw<{ count: string }[]>`SELECT COUNT(*)::text AS count FROM public."AdminAudit"`;
      return { items, total: Number(count.count), page: f.page, pageSize: f.take };
    });
  }
}
