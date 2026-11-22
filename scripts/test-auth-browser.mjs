// UI navigation checks with intercepted auth responses. Real Better Auth/security
// behavior is exercised separately by test:auth; this script never writes a DB.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const origin = new URL(process.argv[2] ?? "http://localhost:3000");
assert(origin.protocol === "http:" && ["localhost", "127.0.0.1"].includes(origin.hostname), "Use a local test server");
for (const path of ["/register", "/login"]) {
  const html = await (await fetch(new URL(path, origin))).text();
  const form = html.match(/<form\b[^>]*class="auth-form"[^>]*>/)?.[0] ?? "";
  const submit = html.match(/<button\b[^>]*type="submit"[^>]*>/)?.[0] ?? "";
  assert(/method="post"/.test(form) && /data-auth-ready="false"/.test(form), "Server auth forms must use POST before hydration");
  assert(/disabled=""/.test(submit), "Server auth submit must be disabled until hydration");
}
const profile = await mkdtemp(join(tmpdir(), "commercehub-browser-"));
const chrome = spawn(process.env.CHROME_PATH ?? "C:/Program Files/Google/Chrome/Application/chrome.exe", [
  "--headless=new", "--disable-gpu", "--no-first-run", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "about:blank",
], { windowsHide: true, stdio: ["ignore", "ignore", "pipe"] });
let socket;
try {
  const endpoint = await new Promise((resolve, reject) => {
    let output = "";
    const timer = setTimeout(() => reject(new Error("Chrome debugging timeout")), 15_000);
    chrome.on("error", reject);
    chrome.stderr.on("data", data => {
      output += data;
      const match = output.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (match) { clearTimeout(timer); resolve(match[1]); }
    });
  });
  const debugOrigin = new URL(endpoint); debugOrigin.protocol = "http:";
  const pages = await (await fetch(`${debugOrigin.origin}/json/list`)).json();
  socket = new WebSocket(pages.find(page => page.type === "page").webSocketDebuggerUrl);
  await new Promise(resolve => socket.addEventListener("open", resolve, { once: true }));
  let id = 0;
  const pending = new Map();
  const listeners = new Map();
  const call = (method, params = {}) => new Promise((resolve, reject) => {
    const requestId = ++id; pending.set(requestId, { resolve, reject });
    socket.send(JSON.stringify({ id: requestId, method, params }));
  });
  socket.addEventListener("message", event => {
    const message = JSON.parse(event.data);
    if (message.id) {
      const waiter = pending.get(message.id); pending.delete(message.id);
      if (message.error) waiter?.reject(new Error(message.error.message)); else waiter?.resolve(message.result);
    } else listeners.get(message.method)?.(message.params);
  });
  const evaluate = async expression => {
    const result = await call("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    if (result.exceptionDetails) throw new Error("Browser evaluation failed");
    return result.result.value;
  };
  const until = async expression => {
    for (let attempt = 0; attempt < 160; attempt++) {
      try { if (await evaluate(expression)) return; } catch { /* A document can be replaced between polls during navigation. */ }
      await delay(100);
    }
    throw new Error(`Browser condition timed out: ${expression}`);
  };
  const navigate = async path => { await call("Page.navigate", { url: new URL(path, origin).href }); };
  const fill = async (name, value) => evaluate(`(() => { const input = document.querySelector('[name="${name}"]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ${JSON.stringify(value)}); input.dispatchEvent(new Event('input', {bubbles:true})); })()`);
  const clickText = async text => evaluate(`Array.from(document.querySelectorAll('button')).find(button => button.textContent.trim() === ${JSON.stringify(text)}).click()`);
  let session = null;
  let registered = 0;
  let signIns = 0;
  const customer = { id: "browser-fixture", name: "Test Customer", email: "fixture@example.test", emailVerified: false };
  const makeSession = verified => ({ user: { ...customer, emailVerified: verified }, sessionId: `fixture-${++signIns}`, expiresAt: new Date(Date.now() + 60_000).toISOString() });
  listeners.set("Fetch.requestPaused", async ({ requestId, request }) => {
    const path = new URL(request.url).pathname;
    let body = { ok: true }; let status = 200;
    if (path.startsWith("/api/cart")) body = { cart: { items: [], totals: [] } };
    else if (path.endsWith("/get-session")) body = session;
    else if (path.endsWith("/sign-up/email")) { registered++; body = { message: "Please sign in." }; }
    else if (path.endsWith("/sign-in/email")) session = makeSession(false);
    else if (path.endsWith("/request-sign-in")) body = { message: "If eligible, check your email for a sign-in code." };
    else if (path.endsWith("/sign-in/email-otp")) {
      if (JSON.parse(request.postData).otp !== "012345") { status = 401; body = { error: "Invalid or expired sign-in code." }; }
      else session = makeSession(true);
    } else { status = 404; body = { error: "Fixture endpoint unavailable." }; }
    await call("Fetch.fulfillRequest", { requestId, responseCode: status,
      responseHeaders: [{ name: "Content-Type", value: "application/json" }, { name: "Cache-Control", value: "no-store" }], body: Buffer.from(JSON.stringify(body)).toString("base64") });
  });
  await call("Page.enable"); await call("Runtime.enable");
  await call("Fetch.enable", { patterns: [{ urlPattern: `${origin.origin}/api/auth/*` }, { urlPattern: `${origin.origin}/api/cart*` }] });
  await navigate("/register"); await until("!!document.querySelector('.auth-form[data-auth-ready=true] input[name=name]')");
  assert.equal(await evaluate("document.querySelector('.auth-form').method"), "post");
  await fill("name", customer.name); await fill("email", customer.email); await fill("password", "A browser fixture passphrase 123!");
  await evaluate("document.querySelector('.auth-form').requestSubmit()");
  await until("location.pathname === '/login' && !!document.querySelector('.auth-success')");
  await until("!!document.querySelector('.auth-form[data-auth-ready=true]')");
  assert.equal(registered, 1); assert.equal(session, null);
  await fill("email", customer.email); await fill("password", "A browser fixture passphrase 123!");
  await evaluate("document.querySelector('.auth-form').requestSubmit()");
  await until("location.pathname === '/' && !!document.querySelector('.verification-notice') && document.querySelector('.header-actions').textContent.includes('Your account')");
  assert.equal(await evaluate("document.querySelector('.verification-notice a').getAttribute('href')"), "/verify-email");
  await evaluate("document.querySelector('.verification-notice button').click()");
  await until("!document.querySelector('.verification-notice')");
  await navigate("/login"); await until("location.pathname === '/'");
  await navigate("/register"); await until("location.pathname === '/'");
  // Verify a fresh login session can show the reminder again, then a verified
  // snapshot removes it. No auth cookie or real customer is forged on the server.
  session = makeSession(false); await evaluate("window.dispatchEvent(new Event('focus'))");
  await until("!!document.querySelector('.verification-notice')");
  session = { ...session, user: { ...session.user, emailVerified: true } };
  await evaluate("window.dispatchEvent(new Event('focus'))"); await until("!document.querySelector('.verification-notice')");
  session = null; await navigate("/login"); await until("!!document.querySelector('.auth-form[data-auth-ready=true]')");
  await clickText("Sign in with email code"); await fill("email", customer.email);
  await evaluate("document.querySelector('.auth-form').requestSubmit()"); await until("!!document.querySelector('[name=otp]')");
  await fill("otp", "000000"); await evaluate("document.querySelector('.auth-form').requestSubmit()"); await until("!!document.querySelector('[role=alert]')");
  assert.equal(await evaluate("location.pathname"), "/login"); assert.equal(session, null);
  await fill("otp", "012345"); await evaluate("document.querySelector('.auth-form').requestSubmit()");
  await until("location.pathname === '/' && document.querySelector('.header-actions')?.textContent.includes('Your account')");
  assert.equal(await evaluate("!!document.querySelector('.verification-notice')"), false);
  await navigate("/login"); await until("location.pathname === '/'");
  // Put an unauthenticated auth page in history, then sign in in another tab
  // (represented by the fixture) before restoring that page with Back.
  const verifiedSession = session;
  session = null; await navigate("/register"); await until("!!document.querySelector('.auth-form[data-auth-ready=true] [name=name]')");
  session = verifiedSession; await navigate("/");
  await until("document.querySelector('.header-actions')?.textContent.includes('Your account')");
  const history = await call("Page.getNavigationHistory");
  const authEntry = history.entries.findLast(entry => new URL(entry.url).pathname === "/register");
  assert(authEntry, "A real auth-page history entry must be restored");
  await call("Page.navigateToHistoryEntry", { entryId: authEntry.id }); await until("location.pathname === '/'");
  const afterBack = await call("Page.getNavigationHistory");
  const forward = afterBack.entries[afterBack.currentIndex + 1];
  if (forward) { await call("Page.navigateToHistoryEntry", { entryId: forward.id }); await until("location.pathname === '/'"); }
  session = null; await evaluate("window.dispatchEvent(new Event('pageshow'))");
  await until("!!document.querySelector('.header-actions') && !document.querySelector('.header-actions').textContent.includes('Your account')");
  await navigate("/verify-email"); await until("location.pathname === '/login'");
  console.log("PASS: browser registration confirmation, password/OTP navigation, auth-page guards, navbar refresh, reminder dismissal/future session/verification, expired-session revalidation and anonymous verification guard (intercepted auth fixtures).");
} finally {
  socket?.close(); chrome.kill();
  if (chrome.exitCode === null) await new Promise(resolve => chrome.once("exit", resolve));
  assert(profile.startsWith(join(tmpdir(), "commercehub-browser-")), "Unexpected temporary profile path");
  await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
}
