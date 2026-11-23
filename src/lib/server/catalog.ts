import "server-only";
import { getPrisma } from "../prisma";
import { loadCatalog } from "../catalog-mapper";
import { PRODUCTION_DATABASE, publicDeployment } from "../deployment-policy";
import { managedPublicationVariants } from "../admin/publication";

export async function getPublicCatalog() {
  return loadCatalog(async () => getPrisma().$transaction(async (tx) => {
    await tx.$executeRaw`SET TRANSACTION READ ONLY`;
    const [database] = await tx.$queryRaw<{ name: string; schema: string }[]>`
      SELECT current_database() AS name, current_schema() AS schema
    `;
    if (database?.name !== (publicDeployment(process.env) ? PRODUCTION_DATABASE : "commercehub_dev") || database.schema !== "public") {
      throw new Error("Unexpected catalog database.");
    }
    const categories = await tx.category.findMany({
      where: { products: { some: { status: "ACTIVE", variants: { some: { isActive: true, currency: "INR" } } } } },
      select: { id: true, slug: true, name: true, description: true }, orderBy: { name: "asc" },
    });
    const products = await tx.product.findMany({
      where: { status: "ACTIVE", variants: { some: { isActive: true, currency: "INR" } } },
      select: { id: true, slug: true, name: true, description: true, brand: true,
        categoryId: true, status: true, createdAt: true }, orderBy: [{ createdAt: "desc" }, { slug: "asc" }],
    });
    const productIds = products.map((product) => product.id);
    const images = await tx.productImage.findMany({
      where: { productId: { in: productIds } },
      select: { id: true, productId: true, url: true, altText: true, position: true }, orderBy: { position: "asc" },
    });
    const variants = await tx.productVariant.findMany({
      where: { productId: { in: productIds }, isActive: true, currency: "INR" },
      select: { id: true, productId: true, sku: true, name: true, priceMinor: true,
        compareAtPriceMinor: true, currency: true, isActive: true }, orderBy: { sku: "asc" },
    });
    const inventory = await tx.inventory.findMany({
      where: { variantId: { in: variants.map((variant) => variant.id) } },
      select: { variantId: true, quantity: true },
    });
    const managedVariants: typeof variants = [];
    if (process.env.COMMERCEHUB_ADMIN_ENABLED === "true") {
      const approvals = await tx.$queryRaw<{ resourceId: string; after: unknown }[]>`SELECT DISTINCT ON (a."resourceId") a."resourceId", a.after FROM public."AdminAudit" a
        JOIN public."Product" p ON p.id=a."resourceId" WHERE a.action IN ('PRODUCT_CREATED','PRODUCT_UPDATED')
        AND (a.after->>'updatedAt')::timestamptz=p."updatedAt" ORDER BY a."resourceId",a."createdAt" DESC,a.id DESC`;
      managedVariants.push(...managedPublicationVariants({ products, images, variants }, approvals));
    }
    return { categories, products, images, variants, inventory, managedVariants };
  }, { isolationLevel: "RepeatableRead", timeout: 15_000, maxWait: 5_000 }));
}
