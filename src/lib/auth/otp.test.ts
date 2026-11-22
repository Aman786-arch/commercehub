import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes, createHmac } from "node:crypto";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve, dirname, basename } from "node:path";
import { memoryAdapter } from "better-auth/adapters/memory";
import { createCustomerAuth, type Consume } from "./factory";
import { authEnvironment, publicCustomer } from "./policy";
import { handleCustomerAuth } from "./http";
import { createVerificationEmailTransport, type VerificationEmail, type DeliverVerificationEmail } from "./email";

const password = "An original verification passphrase 123!";
type Row = Record<string, unknown>;
function setup(production = false, overrideDelivery?: DeliverVerificationEmail, signupTasks?: (() => Promise<void>)[]) {
  const config = authEnvironment({ NODE_ENV: production ? "production" : "development", BETTER_AUTH_URL: production ? "https://commercehub-aman.vercel.app" : "http://localhost:3000", BETTER_AUTH_SECRET: randomBytes(48).toString("base64url") });
  const database: Record<string, Row[]> = { user: [], session: [], account: [], verification: [] };
  const mail: VerificationEmail[] = [];
  let now = Date.now();
  const counters = new Map<string, { count: number; expires: number }>();
  const consume: Consume = async (key, rule) => {
    const old = counters.get(key);
    const entry = old && old.expires > now ? old : { count: 0, expires: now + rule.window * 1000 };
    entry.count++; counters.set(key, entry);
    return { allowed: entry.count <= rule.max, retryAfter: entry.count <= rule.max ? null : Math.ceil((entry.expires - now) / 1000) };
  };
  const auth = createCustomerAuth(config, memoryAdapter(database), consume, overrideDelivery ?? (async message => { mail.push(message); }), signupTasks ? task => { signupTasks.push(task); } : undefined);
  const deps = { config: () => config, handler: (request: Request) => auth.handler(request), consume,
    customer: async (headers: Headers) => {
      const session = await auth.api.getSession({ headers, query: { disableCookieCache: true, disableRefresh: true } });
      return session ? publicCustomer(session.user) : null;
    },
    resend: (email: string) => auth.requestEmailVerification(email),
    requestSignInCode: (email: string) => auth.requestSignInCode(email),
    canSignInWithCode: (email: string) => auth.canSignInWithCode(email),
  };
  const send = (path: string, body: unknown, cookie?: string, origin = config.origin) => handleCustomerAuth(new Request(`${config.origin}/api/auth/${path}`, {
    method: "POST", headers: { Origin: origin, "Content-Type": "application/json", "Sec-Fetch-Site": "same-origin", ...(cookie ? { Cookie: cookie } : {}) }, body: JSON.stringify(body),
  }), deps);
  const register = async (email = "customer@example.com") => {
    const response = await send("sign-up/email", { name: "Customer", email, password });
    assert.equal(response.status, 200); return response;
  };
  const login = async (email = "customer@example.com") => {
    const response = await send("sign-in/email", { email, password });
    assert.equal(response.status, 200);
    return response.headers.getSetCookie().find(value => value.startsWith(`${production ? "__Secure-" : ""}commercehub.session=`))!.split(";")[0];
  };
  return { auth, config, database, mail, send, register, login, advance: (milliseconds: number) => { now += milliseconds; } };
}

test("registration sends exactly one six-digit OTP and stores only a keyed hash with five-minute expiry", async () => {
  const { register, database, mail, config } = setup();
  const first = await register(); const duplicate = await register();
  assert.deepEqual(await first.json(), await duplicate.json());
  assert.equal(mail.length, 1); assert.match(mail[0].code, /^\d{6}$/);
  assert.equal(database.session.length, 0);
  const record = database.verification.find(row => row.identifier === "email-verification-otp-customer@example.com")!;
  assert(record);
  assert.equal(record.value, createHmac("sha256", config.secret).update(`commercehub:email-verification:${mail[0].code}`).digest("hex") + ":0");
  assert(Math.abs(new Date(record.expiresAt as Date).getTime() - Date.now() - 300_000) < 2000);
  assert(!JSON.stringify(await (await register("other@example.com")).json()).includes(mail[0].code));
});

test("successful verification preserves password/session, marks email verified and rejects replay", async () => {
  const { register, login, send, auth, database, mail } = setup(true);
  await register(); const cookie = await login();
  const hash = database.account[0].password; const token = database.session[0].token;
  const response = await send("email-otp/verify-email", { otp: mail[0].code }, cookie);
  assert.equal(response.status, 200); assert.deepEqual(await response.json(), { ok: true });
  assert.equal(database.user[0].emailVerified, true); assert.equal(database.account[0].password, hash);
  assert.equal(database.session.length, 1); assert.equal(database.session[0].token, token);
  const refreshed = await auth.api.getSession({ headers: new Headers({ cookie }), query: { disableCookieCache: true, disableRefresh: true } });
  assert.equal(refreshed?.user.emailVerified, true); assert.equal(refreshed?.session.token, token);
  assert.equal((await send("email-otp/verify-email", { otp: mail[0].code }, cookie)).status, 400);
  await assert.rejects(() => auth.api.verifyEmailOTP({ body: { email: "customer@example.com", otp: mail[0].code } }));
});

test("signup delivery can run after the generic response without resending for duplicate registrations", async () => {
  const tasks: (() => Promise<void>)[] = [];
  const { register, mail } = setup(false, undefined, tasks);
  const first = await register(); const duplicate = await register();
  assert.deepEqual(await first.json(), await duplicate.json());
  assert.equal(tasks.length, 1); assert.equal(mail.length, 0);
  await tasks[0](); assert.equal(mail.length, 1);
});

test("expired OTPs fail with the same generic error and do not verify the user", async () => {
  const { register, login, send, database, mail } = setup();
  await register(); const cookie = await login();
  database.verification[0].expiresAt = new Date(Date.now() - 1);
  const response = await send("email-otp/verify-email", { otp: mail[0].code }, cookie);
  assert.equal(response.status, 400); assert.deepEqual(await response.json(), { error: "Invalid or expired verification code." });
  assert.equal(database.user[0].emailVerified, false);
});

test("five incorrect attempts exhaust the code and further guesses are rate limited", async () => {
  const { register, login, send, auth, database, mail } = setup();
  await register(); const cookie = await login();
  const wrong = mail[0].code === "000000" ? "111111" : "000000";
  for (let i = 0; i < 5; i++) assert.equal((await send("email-otp/verify-email", { otp: wrong }, cookie)).status, 400);
  const locked = await send("email-otp/verify-email", { otp: mail[0].code }, cookie);
  assert.equal(locked.status, 429); assert(locked.headers.has("Retry-After"));
  await assert.rejects(() => auth.api.verifyEmailOTP({ body: { email: "customer@example.com", otp: mail[0].code } }));
  assert.equal(database.user[0].emailVerified, false);
});

test("concurrent uses of the same OTP have exactly one successful consumer", async () => {
  const { register, auth, mail } = setup(); await register();
  const results = await Promise.allSettled([1, 2].map(() => auth.api.verifyEmailOTP({ body: { email: "customer@example.com", otp: mail[0].code } })));
  assert.equal(results.filter(result => result.status === "fulfilled").length, 1);
});

test("resend enforces initial cooldown, rotates codes and limits delivery to five per hour", async () => {
  const { register, login, send, advance, mail } = setup(); await register(); const cookie = await login();
  const cooldown = await send("email-otp/send-verification-otp", {}, cookie);
  assert.equal(cooldown.status, 429); assert.equal(mail.length, 1);
  for (let i = 0; i < 4; i++) {
    advance(61_000);
    const response = await send("email-otp/send-verification-otp", {}, cookie);
    assert.equal(response.status, 200); assert(!JSON.stringify(await response.json()).includes(mail.at(-1)!.code));
  }
  assert.equal(mail.length, 5); advance(61_000);
  assert.equal((await send("email-otp/send-verification-otp", {}, cookie)).status, 429);
  assert.equal(mail.length, 5);
  const latest = mail.at(-1)!.code;
  if (mail[0].code !== latest) assert.equal((await send("email-otp/verify-email", { otp: mail[0].code }, cookie)).status, 400);
  assert.equal((await send("email-otp/verify-email", { otp: latest }, cookie)).status, 200);
});

test("verification and resend require authentication, bind to its email, and retain CSRF protection", async () => {
  const { register, login, send, mail, database, advance } = setup(); await register(); await register("victim@example.com");
  for (const email of ["customer@example.com", "unknown@example.com"]) {
    assert.equal((await send("email-otp/send-verification-otp", { email })).status, 401);
    assert.equal((await send("email-otp/verify-email", { email, otp: "123456" })).status, 401);
  }
  const cookie = await login(); advance(61_000);
  assert.equal((await send("email-otp/send-verification-otp", { email: "victim@example.com", type: "forget-password" }, cookie)).status, 200);
  assert.equal(mail.at(-1)!.to, "customer@example.com");
  assert.equal((await send("email-otp/verify-email", { otp: mail.at(-1)!.code }, cookie, "https://attacker.example")).status, 403);
  assert.equal((await send("email-otp/verify-email", { email: "victim@example.com", otp: mail.at(-1)!.code }, cookie)).status, 200);
  assert.equal(database.user.find(row => row.email === "customer@example.com")!.emailVerified, true);
  assert.equal(database.user.find(row => row.email === "victim@example.com")!.emailVerified, false);
  for (const path of ["email-otp/get-verification-otp", "email-otp/create-verification-otp", "email-otp/check-verification-otp", "email-otp/reset-password"]) {
    assert.equal((await send(path, {}, cookie)).status, 404);
  }
});

for (const production of [false, true]) {
  test(`verified-only passwordless login creates a secure session only after redemption (${production ? "production" : "development"})`, async () => {
    const { register, login, send, database, mail, auth } = setup(production);
    await register();
    const passwordCookie = await login();
    const passwordHash = database.account[0].password;
    const passwordToken = database.session[0].token;
    assert.equal((await send("email-otp/verify-email", { otp: mail[0].code }, passwordCookie)).status, 200);
    assert.equal((await send("email-otp/request-sign-in", { email: " Customer@Example.COM " })).status, 200);
    const code = mail.find(message => message.purpose === "sign-in")!.code;
    assert.match(code, /^\d{6}$/);
    assert.equal(database.session.length, 1);
    const row = database.verification.find(row => row.identifier === "sign-in-otp-customer@example.com")!;
    assert(row); assert(!String(row.value).includes(code));
    assert(Math.abs(new Date(row.expiresAt as Date).getTime() - Date.now() - 300_000) < 2000);
    const response = await send("sign-in/email-otp", { email: "CUSTOMER@example.com", otp: code, rememberMe: true });
    assert.equal(response.status, 200); assert.deepEqual(await response.json(), { ok: true });
    const cookie = response.headers.getSetCookie().find(value => value.startsWith(`${production ? "__Secure-" : ""}commercehub.session=`))!;
    assert(cookie); assert.match(cookie, /HttpOnly/i); assert.match(cookie, /SameSite=Lax/i);
    if (production) assert.match(cookie, /Secure/i);
    assert(!/Max-Age|Expires=/i.test(cookie)); // Browser-session cookie policy applies to both login methods.
    assert.equal(database.session.length, 2);
    assert(Math.abs(new Date(database.session[1].expiresAt as Date).getTime() - Date.now() - 86_400_000) < 2000);
    assert.equal(database.session[0].token, passwordToken); assert.equal(database.account[0].password, passwordHash);
    const session = await auth.api.getSession({ headers: new Headers({ cookie: cookie.split(";")[0] }), query: { disableCookieCache: true, disableRefresh: true } });
    assert.equal(session?.user.emailVerified, true);
    assert.equal((await send("sign-in/email-otp", { email: "customer@example.com", otp: code })).status, 401);
  });
}

test("unknown/unverified code requests and redemptions are indistinguishable and never promote accounts", async () => {
  const { register, login, send, auth, database, mail } = setup();
  await register(); await login();
  const before = { hash: database.account[0].password, token: database.session[0].token };
  const missing = await send("email-otp/request-sign-in", { email: "missing@example.com" });
  const unverified = await send("email-otp/request-sign-in", { email: "customer@example.com" });
  assert.equal(missing.status, 200); assert.deepEqual(await missing.json(), await unverified.json());
  assert.equal(mail.length, 1); assert.equal(database.verification.filter(row => String(row.identifier).startsWith("sign-in-otp-")).length, 0);
  const unknownLogin = await send("sign-in/email-otp", { email: "missing@example.com", otp: "123456" });
  const unverifiedLogin = await send("sign-in/email-otp", { email: "customer@example.com", otp: "123456" });
  assert.equal(unknownLogin.status, 401); assert.deepEqual(await unknownLogin.json(), await unverifiedLogin.json());
  // Even a code minted via the internal plugin API cannot bypass the factory hook.
  await auth.api.sendVerificationOTP({ body: { email: "customer@example.com", type: "sign-in" } });
  await assert.rejects(() => auth.api.signInEmailOTP({ body: { email: "customer@example.com", otp: mail.at(-1)!.code } }));
  assert.equal(database.user[0].emailVerified, false); assert.equal(database.account[0].password, before.hash);
  assert.equal(database.session.length, 1); assert.equal(database.session[0].token, before.token);
});

test("sign-in code expiry, wrong attempts, replay and purpose isolation are enforced", async () => {
  const { register, send, database, mail, advance } = setup();
  await register(); database.user[0].emailVerified = true;
  await send("email-otp/request-sign-in", { email: "customer@example.com" });
  const code = mail.at(-1)!.code;
  const row = database.verification.find(row => row.identifier === "sign-in-otp-customer@example.com")!;
  row.expiresAt = new Date(Date.now() - 1);
  assert.equal((await send("sign-in/email-otp", { email: "customer@example.com", otp: code })).status, 401);
  assert.equal(database.session.length, 0);
  advance(301_000);
  await send("email-otp/request-sign-in", { email: "customer@example.com" });
  const latest = mail.at(-1)!.code;
  const wrong = latest === "000000" ? "111111" : "000000";
  for (let i = 0; i < 5; i++) assert.equal((await send("sign-in/email-otp", { email: "customer@example.com", otp: wrong })).status, 401);
  assert.equal((await send("sign-in/email-otp", { email: "customer@example.com", otp: latest })).status, 429);
  assert.equal(database.session.length, 0);
});

test("sign-in resend rotates codes, enforces cooldown/hourly budget and does not expose transport failures", async () => {
  const { register, send, database, mail, advance } = setup();
  await register(); database.user[0].emailVerified = true;
  await send("email-otp/request-sign-in", { email: "customer@example.com" });
  const previous = mail.at(-1)!.code;
  const cooldown = await send("email-otp/request-sign-in", { email: "CUSTOMER@example.com" });
  assert.equal(cooldown.status, 429); assert(cooldown.headers.has("retry-after"));
  advance(61_000); await send("email-otp/request-sign-in", { email: "customer@example.com" });
  const latest = mail.at(-1)!.code;
  if (previous !== latest) assert.equal((await send("sign-in/email-otp", { email: "customer@example.com", otp: previous })).status, 401);
  for (let i = 0; i < 3; i++) { advance(61_000); assert.equal((await send("email-otp/request-sign-in", { email: "customer@example.com" })).status, 200); }
  advance(61_000); assert.equal((await send("email-otp/request-sign-in", { email: "customer@example.com" })).status, 429);
  const broken = setup(false, async () => { throw new Error("private smtp credentials"); });
  await broken.register(); broken.database.user[0].emailVerified = true;
  const failure = await broken.send("email-otp/request-sign-in", { email: "customer@example.com" });
  assert.equal(failure.status, 200); assert(!JSON.stringify(await failure.json()).includes("private"));
});

test("code login requires exact origin and persistent throttles even for unknown users", async () => {
  const { send } = setup();
  for (const path of ["email-otp/request-sign-in", "sign-in/email-otp"]) {
    assert.equal((await send(path, { email: "missing@example.com", otp: "123456" }, undefined, "https://evil.example")).status, 403);
  }
  for (let i = 0; i < 5; i++) assert.equal((await send("sign-in/email-otp", { email: "missing@example.com", otp: "123456" })).status, 401);
  assert.equal((await send("sign-in/email-otp", { email: "MISSING@example.com", otp: "123456" })).status, 429);
});

test("concurrent sign-in redemption is single-use, and verification codes cannot substitute for login codes", async () => {
  const { register, send, database, mail } = setup();
  await register(); database.user[0].emailVerified = true;
  const verification = mail[0].code;
  assert.equal((await send("sign-in/email-otp", { email: "customer@example.com", otp: verification })).status, 401);
  await send("email-otp/request-sign-in", { email: "customer@example.com" });
  const code = mail.at(-1)!.code;
  const responses = await Promise.all([1, 2].map(() => send("sign-in/email-otp", { email: "customer@example.com", otp: code })));
  assert.deepEqual(responses.map(response => response.status).sort(), [200, 401]);
  assert.equal(database.session.length, 1);
});

test("expired authenticated verification requires a fresh login without mutating account credentials", async () => {
  const { register, login, send, database, mail } = setup();
  await register(); const cookie = await login(); const hash = database.account[0].password;
  database.session[0].expiresAt = new Date(0);
  assert.equal((await send("email-otp/verify-email", { otp: mail[0].code }, cookie)).status, 401);
  assert.equal((await send("email-otp/send-verification-otp", {}, cookie)).status, 401);
  assert.equal(database.user[0].emailVerified, false); assert.equal(database.account[0].password, hash);
});

test("delivery failures do not expose account existence and authenticated resend can recover", async () => {
  let failing = true;
  const received: VerificationEmail[] = [];
  const { register, login, send, advance } = setup(false, async message => { if (failing) throw new Error("Private SMTP failure"); received.push(message); });
  const first = await register(); const duplicate = await register();
  assert.deepEqual(await first.json(), await duplicate.json());
  const cookie = await login(); advance(61_000);
  assert.equal((await send("email-otp/send-verification-otp", {}, cookie)).status, 503);
  failing = false; advance(61_000);
  assert.equal((await send("email-otp/send-verification-otp", {}, cookie)).status, 200);
  assert.equal(received.length, 1);
});

test("local mailbox captures email privately without an HTTP inbox or provider", async () => {
  const base = resolve(tmpdir());
  const dir = await mkdtemp(join(base, "commercehub-mail-test-"));
  try {
    await createVerificationEmailTransport({ NODE_ENV: "development", EMAIL_TRANSPORT: "file" }, dir)({ to: "customer@example.test", code: "001234" });
    const [file] = await readdir(dir); const message = JSON.parse(await readFile(join(dir, file), "utf8"));
    assert.equal(message.to, "customer@example.test"); assert(message.text.includes("001234")); assert(message.text.includes("5 minutes"));
  } finally {
    assert.equal(dirname(resolve(dir)), base);
    assert(basename(dir).startsWith("commercehub-mail-test-"));
    await rm(dir, { recursive: true, force: true });
  }
});

test("production forbids file delivery and unconfigured SMTP, and configured SMTP enforces TLS", async () => {
  assert.throws(() => createVerificationEmailTransport({ NODE_ENV: "production", EMAIL_TRANSPORT: "file" }));
  assert.throws(() => createVerificationEmailTransport({ NODE_ENV: "production" }));
  let sent = false;
  const transport = createVerificationEmailTransport({ NODE_ENV: "production", EMAIL_TRANSPORT: "smtp", SMTP_HOST: "smtp.example.test", SMTP_PORT: "587", SMTP_USER: "test-user", SMTP_PASSWORD: "test-not-a-real-secret", EMAIL_FROM: "shop@example.test" }, undefined, options => {
    assert.equal(options.requireTLS, true); assert.equal(options.tls?.rejectUnauthorized, true); assert.equal(options.secure, false);
    return { sendMail: async message => { assert.equal(message.to, "customer@example.test"); assert(message.text.includes("123456")); sent = true; } };
  });
  await transport({ to: "customer@example.test", code: "123456" }); assert(sent);
});

const gmailSettings = { NODE_ENV: "development", EMAIL_TRANSPORT: "smtp", SMTP_HOST: "smtp.gmail.com", SMTP_PORT: "587", SMTP_USER: "sender@gmail.com", EMAIL_FROM: "sender@gmail.com", SMTP_PASSWORD: "abcd efgh ijkl mnop" } satisfies NodeJS.ProcessEnv;

for (const port of ["587", "465"]) {
  test(`development Gmail SMTP supports grouped app passwords and both OTP purposes on port ${port}`, async () => {
    const sent: { subject: string; text: string }[] = [];
    const transport = createVerificationEmailTransport({ ...gmailSettings, SMTP_PORT: port }, undefined, options => {
      assert.equal(options.host, "smtp.gmail.com"); assert.equal(options.port, Number(port));
      assert.equal(options.secure, port === "465"); assert.equal(options.requireTLS, true);
      assert.equal(options.tls?.rejectUnauthorized, true); assert.equal(options.logger, false); assert.equal(options.debug, false);
      assert.deepEqual(options.auth, { user: "sender@gmail.com", pass: "abcdefghijklmnop" });
      assert.equal(options.connectionTimeout, 10_000); assert.equal(options.socketTimeout, 15_000);
      return { sendMail: async message => { assert.equal(message.from, "sender@gmail.com"); sent.push(message); return { accepted: [message.to], rejected: [] }; } };
    });
    await transport({ to: "recipient@gmail.com", code: "001234", purpose: "verification" });
    await transport({ to: "recipient@gmail.com", code: "005678", purpose: "sign-in" });
    assert.equal(sent[0].subject, "Verify your CommerceHub email"); assert(sent[0].text.includes("001234"));
    assert.equal(sent[1].subject, "Your CommerceHub sign-in code"); assert(sent[1].text.includes("005678"));
  });
}

test("SMTP validation rejects unsafe or incomplete settings without echoing private values or creating a client", () => {
  const cases = [
    { SMTP_HOST: "smtp.gmail.com\r\nsecret-host" }, { SMTP_HOST: "https://smtp.gmail.com" },
    { SMTP_PORT: "25" }, { SMTP_PORT: "5.87e2" }, { SMTP_USER: "sender" },
    { SMTP_PASSWORD: "ordinary-password" }, { SMTP_PASSWORD: "<GOOGLE_APP_PASSWORD>" },
    { SMTP_PASSWORD: "abcdefgh\nijklmnop" }, { SMTP_PASSWORD: "" },
    { EMAIL_FROM: "different@gmail.com" }, { EMAIL_FROM: "Sender <sender@gmail.com>" },
    { EMAIL_FROM: "sender@gmail.com\r\nBcc: secret@example.test" }, { SMTP_USER: "sender@gmail.com\0" },
  ];
  for (const overrides of cases) {
    assert.throws(() => createVerificationEmailTransport({ ...gmailSettings, ...overrides }, undefined, () => { assert.fail("Invalid settings must not create SMTP clients"); }), error => {
      assert(error instanceof Error); assert(!error.message.includes("secret")); assert(!error.message.includes("abcdefghijklmnop"));
      return true;
    });
  }
});

test("non-Gmail SMTP passwords are preserved exactly rather than normalized as app passwords", async () => {
  const transport = createVerificationEmailTransport({ ...gmailSettings, SMTP_HOST: "smtp.example.test", SMTP_USER: "test-user", SMTP_PASSWORD: "a password with spaces" }, undefined, options => {
    assert.deepEqual(options.auth, { user: "test-user", pass: "a password with spaces" });
    return { sendMail: async () => ({ rejected: [] }) };
  });
  await transport({ to: "customer@example.test", code: "001234" });
});

test("SMTP rejection and provider exceptions are sanitized without file fallback or secret-bearing causes", async () => {
  const base = resolve(tmpdir()); const dir = await mkdtemp(join(base, "commercehub-smtp-test-"));
  try {
    for (const sendMail of [async () => { throw new Error("SMTP auth private-password OTP 001234 session private-token"); }, async () => ({ rejected: ["recipient@gmail.com"] })]) {
      const transport = createVerificationEmailTransport(gmailSettings, dir, () => ({ sendMail }));
      await assert.rejects(() => transport({ to: "recipient@gmail.com", code: "001234" }), error => {
        assert(error instanceof Error); assert.equal(error.message, "Email delivery is temporarily unavailable."); assert.equal(error.cause, undefined);
        assert(!error.stack?.includes("private-password")); assert(!error.stack?.includes("001234")); return true;
      });
    }
    assert.deepEqual(await readdir(dir), []);
  } finally {
    assert.equal(dirname(resolve(dir)), base); assert(basename(dir).startsWith("commercehub-smtp-test-"));
    await rm(dir, { recursive: true, force: true });
  }
});
