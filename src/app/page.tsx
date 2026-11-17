import { Storefront } from "@/components/storefront";
import { Suspense } from "react";
import { connection } from "next/server";
import { getPublicCatalog } from "@/lib/server/catalog";

async function Catalog() {
  // Keep database work out of static generation, even when credentials exist.
  // Do not catch Next.js's prerender interruption inside the catalog error handler.
  await connection();
  const catalog = await getPublicCatalog();
  return <Storefront catalog={catalog} />;
}

export default function Home() {
  return <Suspense fallback={<Storefront catalog={{ status: "loading", categories: [], products: [] }} />}><Catalog /></Suspense>;
}
