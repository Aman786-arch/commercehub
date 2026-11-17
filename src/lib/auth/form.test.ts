import test from "node:test";
import assert from "node:assert/strict";
import { submitCustomerAuth } from "./form";

for (const mode of ["login", "register"] as const) {
  test(`${mode} success resets the form and redirects to the storefront, then refreshes`, async () => {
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
    assert.deepEqual(events, ["reset", "replace:/", "refresh"]);
  });
}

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
