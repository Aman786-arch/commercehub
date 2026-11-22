import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { memoryAdapter } from "better-auth/adapters/memory";
import { createCustomerAuth, type Consume } from "./factory";
import { authEnvironment, normalizeEmail, sameOriginMutation, validPassword, type PublicCustomer } from "./policy";
import { handleCustomerAuth } from "./http";
import { accountResponse, readCustomer } from "./access";

const password = "A unique long passphrase 123!";

function setup(production = false) {
  const config = authEnvironment({ NODE_ENV: production ? "production" : "development",
    BETTER_AUTH_URL: production ? "https://commercehub-aman.vercel.app" : "http://localhost:3000",
    BETTER_AUTH_SECRET: randomBytes(48).toString("base64url") });
  const database: Record<string, Record<string, unknown>[]> = { user: [], account: [], session: [], verification: [] };
  const limits = new Map<string, { count: number; expires: number }>();
  const consume: Consume = async (key, rule) => {
    const old = limits.get(key);
    const value = old && old.expires > Date.now() ? old : { count: 0, expires: Date.now() + rule.window * 1000 };
    value.count++; limits.set(key, value);
    return { allowed: value.count <= rule.max, retryAfter: value.count <= rule.max ? null : Math.ceil((value.expires - Date.now()) / 1000) };
  };
  const auth = createCustomerAuth(config, memoryAdapter(database), consume, async () => {});
  const deps = { config: () => config, handler: (request: Request) => auth.handler(request), consume };
  const request = (path: string, body?: unknown, cookie?: string, extra?: Record<string, string>) => new Request(`${config.origin}/api/auth/${path}`, {
    method: body === undefined ? "GET" : "POST", headers: { Origin: config.origin, "Content-Type": "application/json", "Sec-Fetch-Site": "same-origin", ...(cookie ? { Cookie: cookie } : {}), ...extra },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const send = (path: string, body?: unknown, cookie?: string, extra?: Record<string, string>) => handleCustomerAuth(request(path, body, cookie, extra), deps);
  return { config, database, auth, send, request, deps, limits };
}

test("email normalization preserves plus-addressing and rejects malformed addresses", () => {
  assert.equal(normalizeEmail("  Customer+Shopping@Example.COM "), "customer+shopping@example.com");
  for (const bad of ["bad", "a..b@example.com", ".a@example.com", "a@example", "a@-example.com", "a\n@example.com", "a@" + "x".repeat(64) + ".com"]) assert.equal(normalizeEmail(bad), null);
  assert(validPassword("a long passphrase with spaces"));
  assert(!validPassword("short")); assert(!validPassword("a".repeat(129))); assert(!validPassword("x".repeat(15) + "\0"));
});

test("production fails closed without a strong secret and HTTPS exact origin", () => {
  assert.throws(() => authEnvironment({ NODE_ENV: "production" }));
  const secret = randomBytes(48).toString("hex");
  for (const url of ["http://localhost:3000", "https://shop.example.test/path", "https://user:pass@shop.example.test", "https://shop.example.test?x=1"]) {
    assert.throws(() => authEnvironment({ NODE_ENV: "production", BETTER_AUTH_SECRET: secret, BETTER_AUTH_URL: url }));
  }
  assert.throws(() => authEnvironment({ NODE_ENV: "production", BETTER_AUTH_SECRET: "<PLACEHOLDER_SECRET>", BETTER_AUTH_URL: "https://shop.example.test" }));
  const config = setup(true).config;
  assert(config.secureCookies);
  assert.equal(config.trustedIpHeader, undefined);
});

test("CSRF rejects missing, foreign, same-site sibling origins and simple form posts before auth", async () => {
  const { send, database, config, request } = setup();
  const cases: Record<string, string>[] = [{ Origin: "https://evil.example" }, { Origin: "" }, { "Sec-Fetch-Site": "cross-site" }, { "Sec-Fetch-Site": "same-site" }, { "Content-Type": "application/x-www-form-urlencoded" }];
  for (const headers of cases) {
    assert.equal((await send("sign-in/email", { email: "a@example.com", password }, undefined, headers)).status, 403);
  }
  assert(!sameOriginMutation(new Request(config.origin, { method: "POST" }), config.origin));
  assert(sameOriginMutation(request("sign-out", {}), config.origin));
  assert.equal(database.user.length, 0);
});

test("new production origin accepts same-origin requests and rejects the previous hostname before auth", async () => {
  const { config, request, send, database } = setup(true);
  assert(sameOriginMutation(request("sign-out", {}), config.origin));
  assert.equal((await send("sign-in/email", { email: "a@example.com", password }, undefined,
    { Origin: "https://commercehub-ashen.vercel.app" })).status, 403);
  assert.equal(database.user.length, 0);
  assert.equal(database.session.length, 0);
});

test("registration stores a hash, normalizes email, creates no session and hides duplicates", async () => {
  const { send, database } = setup();
  const body = { name: " Customer ", email: " Customer@Example.COM ", password, emailVerified: true, role: "admin" };
  const first = await send("sign-up/email", body);
  const duplicate = await send("sign-up/email", body);
  assert.equal(first.status, 200); assert.equal(duplicate.status, 200);
  assert.deepEqual(await first.json(), await duplicate.json());
  assert.equal(first.headers.get("set-cookie"), null);
  assert.equal(database.user.length, 1); assert.equal(database.account.length, 1); assert.equal(database.session.length, 0);
  assert.equal(database.user[0].email, "customer@example.com");
  assert.equal(database.user[0].emailVerified, false);
  assert.equal(database.user[0].role, undefined);
  const hash = database.account[0].password;
  assert.equal(typeof hash, "string"); assert.notEqual(hash, password);
  assert(!(hash as string).includes(password));
  assert.match(hash as string, /^\$argon2id\$v=19\$m=65536,t=3,p=1\$/);
});

test("wrong-password and unknown-user login responses are indistinguishable", async () => {
  const { send } = setup();
  await send("sign-up/email", { name: "Customer", email: "customer@example.com", password });
  const wrong = await send("sign-in/email", { email: "customer@example.com", password: "An incorrect long password!" });
  const missing = await send("sign-in/email", { email: "unknown@example.com", password: "An incorrect long password!" });
  assert.equal(wrong.status, 401); assert.equal(missing.status, 401);
  assert.deepEqual(await wrong.json(), await missing.json());
});

test("login, server authorization, revocation and secure cookies work in production mode", async () => {
  const { send, auth, database } = setup(true);
  await send("sign-up/email", { name: "Customer", email: "customer@example.com", password });
  const login = await send("sign-in/email", { email: "CUSTOMER@example.com", password });
  assert.equal(login.status, 200);
  assert.deepEqual(await login.json(), { ok: true });
  const setCookie = login.headers.getSetCookie().find((value) => value.startsWith("__Secure-commercehub.session="));
  assert(setCookie); assert.match(setCookie, /HttpOnly/i); assert.match(setCookie, /Secure/i); assert.match(setCookie, /SameSite=Lax/i); assert.match(setCookie, /Path=\//i); assert(!/Domain=/i.test(setCookie));
  const cookie = setCookie.split(";")[0];
  const get = () => auth.api.getSession({ headers: new Headers({ cookie }), query: { disableCookieCache: true, disableRefresh: true } });
  const customer = await readCustomer(get);
  assert(customer); assert.equal(customer.email, "customer@example.com");
  assert.deepEqual(Object.keys(customer).sort(), ["email", "emailVerified", "id", "name"]);
  const account = await accountResponse(() => readCustomer(get));
  assert.equal(account.status, 200);
  assert.equal((await account.json()).user.id, customer.id);
  const response = await send("get-session", undefined, cookie);
  const payload = await response.json();
  assert.equal(payload.user.id, customer.id);
  assert(!JSON.stringify(payload).includes("token"));
  assert.match(response.headers.get("cache-control")!, /no-store/);
  assert.equal(await readCustomer(() => auth.api.getSession({ headers: new Headers() })), null);
  assert.equal((await send("sign-out", {}, cookie)).status, 200);
  assert.equal(database.session.length, 0);
  assert.equal(await readCustomer(get), null);
  assert.equal((await accountResponse(() => readCustomer(get))).status, 401);
});

test("tampered and expired sessions fail server authorization", async () => {
  const { send, auth, database } = setup();
  await send("sign-up/email", { name: "Customer", email: "customer@example.com", password });
  const login = await send("sign-in/email", { email: "customer@example.com", password });
  const cookie = login.headers.getSetCookie().find(value => value.startsWith("commercehub.session="))!.split(";")[0];
  assert.equal(await readCustomer(() => auth.api.getSession({ headers: new Headers({ cookie: cookie + "tampered" }) })), null);
  database.session[0].expiresAt = new Date(Date.now() - 1000);
  assert.equal(await readCustomer(() => auth.api.getSession({ headers: new Headers({ cookie }), query: { disableCookieCache: true } })), null);
});

test("per-email throttling applies to unknown accounts and cannot be bypassed by spoofed IP headers", async () => {
  const { send } = setup();
  for (let i = 0; i < 5; i++) assert.equal((await send("sign-in/email", { email: "missing@example.com", password }, undefined, { "X-Forwarded-For": `192.0.2.${i}` })).status, 401);
  const response = await send("sign-in/email", { email: "MISSING@example.com", password }, undefined, { "X-Forwarded-For": "198.51.100.10" });
  assert.equal(response.status, 429); assert(response.headers.has("retry-after"));
});

test("unavailable throttle or auth database fails closed without raw errors", async () => {
  const { deps, request } = setup();
  const response = await handleCustomerAuth(request("sign-in/email", { email: "customer@example.com", password }), {
    ...deps, consume: async () => { throw new Error("postgresql://private:secret@database/"); },
  });
  assert.equal(response.status, 503); assert(!JSON.stringify(await response.json()).includes("secret"));
  assert.equal((await handleCustomerAuth(request("get-session"), { ...deps, handler: async () => { throw new Error("private"); } })).status, 503);
  const narrow = await readCustomer(async () => ({ user: { id: "owned", name: "Customer", email: "c@example.com", emailVerified: false, password: "hash", role: "admin" } as PublicCustomer }));
  assert.equal(narrow?.id, "owned"); assert(!JSON.stringify(narrow).includes("hash"));
  const unavailable = await accountResponse(async () => { throw new Error("private database details"); });
  assert.equal(unavailable.status, 503); assert(!JSON.stringify(await unavailable.json()).includes("database details"));
});

test("Better Auth's global/IP limiter is enabled in both development and production", async () => {
  for (const production of [false, true]) {
    const { config, request } = setup(production);
    const auth = createCustomerAuth(config, memoryAdapter({ user: [], account: [], session: [], verification: [] }), async () => ({ allowed: false, retryAfter: 60 }), async () => {});
    const result = await handleCustomerAuth(request("sign-in/email", { email: "customer@example.com", password }), {
      config: () => config, handler: forwarded => auth.handler(forwarded),
      consume: async () => ({ allowed: true, retryAfter: null }),
    });
    assert.equal(result.status, 429);
    assert.equal(result.headers.get("retry-after"), "60");
  }
});

test("future recovery, verification and account-mutation endpoints remain disabled", async () => {
  const { send } = setup();
  for (const path of ["request-password-reset", "verify-email", "change-email", "update-user", "delete-user", "sign-out"]) {
    assert.equal((await send(path)).status, 404);
  }
  assert.equal((await send("sign-up/email", { name: "Customer", email: "c@example.com", password: "short" })).status, 400);
  assert.equal((await send("sign-in/email", { email: "c@example.com", password: "x".repeat(9000) })).status, 400);
});
