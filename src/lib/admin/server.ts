import "server-only";
import { readdir, realpath, stat } from "node:fs/promises";
import { join, sep } from "node:path";
import { authEnvironment, publicCustomer } from "@/lib/auth/policy";
import { consumeAuthLimit, getAuth } from "@/lib/auth/server";
import { AdminError, assertAdminRuntime } from "./policy";
import { AdminRepository } from "./repository";
import { handleAdmin } from "./http";

export function adminRepository() { return new AdminRepository(undefined, assertAdminRuntime(process.env)); }
export function adminHandler(request: Request, path: string[]) {
  return handleAdmin(request, path, {
    config: () => { assertAdminRuntime(process.env); return authEnvironment(process.env); },
    customer: async headers => {
      const session = await getAuth().api.getSession({ headers, query: { disableCookieCache: true, disableRefresh: true } });
      return session ? { ...publicCustomer(session.user), adminSessionId: session.session.id } : null;
    }, repository: adminRepository,
    consume: async userId => (await consumeAuthLimit(`admin:write:${userId}`, { window: 60, max: 30 })).allowed,
    assets: async () => (await readdir(join(process.cwd(), "public/images"), { withFileTypes: true })).filter(e => e.isFile() && /^[A-Za-z0-9][A-Za-z0-9_-]*\.(?:png|jpe?g|webp|avif)$/i.test(e.name)).map(e => "/images/" + e.name).sort(),
    validateImages: async images => {
      const root = await realpath(join(process.cwd(), "public/images"));
      for (const image of images) {
        let path: string;
        try { path = await realpath(join(process.cwd(), "public", image.url)); } catch { throw new AdminError("Choose an image available in this deployment."); }
        if (!path.startsWith(root + sep) || !(await stat(path)).isFile()) throw new AdminError("Image must be an existing storefront asset.");
      }
    },
  });
}
