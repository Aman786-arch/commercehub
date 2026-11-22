import test from "node:test";
import assert from "node:assert/strict";
import { submitCustomerAuth } from "./form";
import { authDestination, authPageDestination, showVerification, type CustomerSession } from "./navigation";

for (const mode of ["login", "register"] as const) {
  test(`${mode} success resets the form and redirects once to its fixed destination, then refreshes`, async () => {
    const events: string[] = [];
    const credentials = { email: "customer@example.com", password: "A unique long passphrase", ...(mode === "register" ? { name: "Customer" } : {}) };
    const request: typeof fetch = async (url, options) => {
      assert.equal(url, `/api/auth/${mode === "register" ? "sign-up" : "sign-in"}/email`);
      assert.equal(options?.method, "POST");
      assert.equal(options?.credentials, "same-origin");
      assert.equal(new Headers(options?.headers).get("Content-Type"), "application/json");
      assert.deepEqual(JSON.parse(options?.body as string), credentials);
      // Neither response-controlled destinations nor registration copy affect navigation.
      return Response.json({ ok: true, message: "Please sign in.", redirectTo: "https://untrusted.example" });
    };
    const result = await submitCustomerAuth(mode, credentials, {
      request, reset: () => events.push("reset"),
      router: { replace: (href) => events.push(`replace:${href}`), refresh: () => events.push("refresh") },
    });
    assert.equal(result, null);
    assert.deepEqual(events, ["reset", `replace:${mode === "register" ? "/login" : "/"}`, "refresh"]);
  });
}

test("successful forms await shared session refresh/navigation, without a second redirect", async () => {
  const events: string[] = [];
  await submitCustomerAuth("login", { email: "a@example.com", password: "long passphrase" }, {
    request: async () => Response.json({ ok: true }), reset: () => events.push("reset"),
    router: { replace: () => assert.fail("Shared completion owns navigation"), refresh: () => assert.fail("Shared completion owns refresh") },
    complete: async kind => { await Promise.resolve(); events.push(`refresh-session:${kind}`, `replace:${authDestination(kind)}`, "refresh-server"); },
  });
  assert.deepEqual(events, ["reset", "refresh-session:login", "replace:/", "refresh-server"]);
});

test("registration/login/verification destinations do not form a redirect loop", () => {
  const session: CustomerSession = { user: { id: "u", name: "Customer", email: "c@example.com", emailVerified: false }, sessionId: "s", expiresAt: new Date(Date.now() + 60_000).toISOString() };
  assert.equal(authDestination("register"), "/login");
  assert.equal(authPageDestination(null), null);
  assert.equal(authDestination("login"), "/");
  assert.equal(authPageDestination(session), "/"); // Both auth pages, including unverified customers.
  assert(showVerification(session, null));
  assert(!showVerification(session, "s"));
  assert(showVerification({ ...session, sessionId: "next-login" }, "s"));
  assert(!showVerification({ ...session, user: { ...session.user, emailVerified: true } }, null));
  assert.equal(authDestination("verify"), "/");
  const expired = { ...session, expiresAt: new Date(0).toISOString() };
  assert.equal(authPageDestination(expired), null);
  assert(!showVerification(expired, null));
  assert.equal(authDestination("logout"), "/login");
});

test("validation, credential, CSRF, throttle and server errors stay on the form", async () => {
  for (const mode of ["login", "register"] as const) {
    for (const status of [400, 401, 403, 429, 503]) {
      const events: string[] = [];
      const result = await submitCustomerAuth(mode, { email: "customer@example.com", password: "invalid" }, {
        request: async () => Response.json({ error: "Safe server error." }, { status }),
        reset: () => events.push("reset"),
        router: { replace: () => events.push("replace"), refresh: () => events.push("refresh") },
      });
      assert.equal(result, "Safe server error.");
      assert.deepEqual(events, []);
    }
  }
});

test("network and invalid JSON failures preserve inputs and do not redirect", async () => {
  const failures: (typeof fetch)[] = [
    async () => { throw new TypeError("Network unavailable"); },
    async () => new Response("not JSON", { status: 200 }),
  ];
  for (const request of failures) {
    const result = await submitCustomerAuth("login", { email: "customer@example.com", password: "unchanged" }, {
      request, reset: () => assert.fail("Must not reset"),
      router: { replace: () => assert.fail("Must not redirect"), refresh: () => assert.fail("Must not refresh") },
    });
    assert.equal(result, "Unable to connect. Please try again shortly.");
  }
});
