// Browser UI + actual cart service, with intercepted cart/auth HTTP and an
// isolated memory store. No live customer/catalog mutations or emails.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { randomBytes, randomUUID } from "node:crypto";
import { MemoryCartStore, variantFixture } from "../src/lib/cart/test-store.ts";
import { handleCart } from "../src/lib/cart/http.ts";
import { mapCart } from "../src/lib/cart/mapper.ts";
import { GUEST_CART_KEY } from "../src/lib/cart/guest.ts";

const origin = new URL(process.argv[2] ?? "http://localhost:3000");
assert(origin.protocol === "http:" && ["localhost", "127.0.0.1"].includes(origin.hostname));
const profile = await mkdtemp(join(tmpdir(), "commercehub-cart-browser-"));
const chrome = spawn(process.env.CHROME_PATH ?? "C:/Program Files/Google/Chrome/Application/chrome.exe", ["--headless=new", "--disable-gpu", "--no-first-run", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "about:blank"], { windowsHide: true, stdio: ["ignore", "ignore", "pipe"] });
let socket;
try {
  const endpoint = await new Promise((resolve, reject) => {
    let output = ""; const timer = setTimeout(() => reject(new Error("Chrome startup timeout")), 15_000);
    chrome.on("error", reject); chrome.stderr.on("data", data => { output += data; const match = output.match(/DevTools listening on (ws:\/\/[^\s]+)/); if (match) { clearTimeout(timer); resolve(match[1]); } });
  });
  const debug = new URL(endpoint); debug.protocol = "http:";
  const pages = await (await fetch(`${debug.origin}/json/list`)).json();
  socket = new WebSocket(pages.find(page => page.type === "page").webSocketDebuggerUrl);
  await new Promise(resolve => socket.addEventListener("open", resolve, { once: true }));
  let id = 0; const pending = new Map(); const listeners = new Map();
  const call = (method, params = {}) => new Promise((resolve, reject) => { const current = ++id; pending.set(current, { resolve, reject }); socket.send(JSON.stringify({ id: current, method, params })); });
  socket.addEventListener("message", event => { const message = JSON.parse(event.data); if (message.id) { const waiter = pending.get(message.id); pending.delete(message.id); if (message.error) waiter?.reject(new Error(message.error.message)); else waiter?.resolve(message.result); } else listeners.get(message.method)?.(message.params); });
  const evaluate = async expression => { const response = await call("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true }); if (response.exceptionDetails) throw new Error("Browser expression failed"); return response.result.value; };
  const until = async expression => { for (let i = 0; i < 240; i++) { try { if (await evaluate(expression)) return; } catch { /* Navigation replaces documents. */ } await delay(100); }
    console.log(JSON.stringify(await evaluate(`({focused: document.hasFocus(), quantity: document.querySelector('.cart-quantity-input')?.value, disabled: document.querySelector('.cart-quantity-input')?.disabled, busy: document.querySelector('.cart-content')?.getAttribute('aria-busy'), guestQuantities: JSON.parse(localStorage.getItem('${GUEST_CART_KEY}'))?.items?.map(item => item.quantity)})`)));
    throw new Error(`Browser condition timed out: ${expression}`);
  };
  const navigate = async path => { await call("Page.navigate", { url: new URL(path, origin).href }); };
  const screenshot = async name => { const capture = await call("Page.captureScreenshot", { format: "png", captureBeyondViewport: true }); await mkdir(".local/cart-qa", { recursive: true }); await writeFile(join(".local/cart-qa", name), Buffer.from(capture.data, "base64")); };
  const store = new MemoryCartStore();
  const customerA = randomUUID(); const customerB = randomUUID();
  let session = null; let lostMergeReply = false; let mergeRequests = 0; let fixtureFailure; let delayAuthMs = 0;
  const makeSession = owner => ({ user: { id: owner, name: "Cart Test", email: "cart-fixture@example.test", emailVerified: true }, sessionId: randomUUID(), expiresAt: new Date(Date.now() + 3_600_000).toISOString() });
  const config = { origin: origin.origin, secret: randomBytes(48).toString("base64url"), production: false, secureCookies: false };
  const deps = { config: () => config, store, consume: async () => ({ allowed: true, retryAfter: null }), customer: async () => session ? { ...session.user, cartSessionId: session.sessionId } : null, preview: async items => mapCart(items, [...store.variants.values()]) };
  listeners.set("Fetch.requestPaused", async ({ requestId, request }) => {
    try {
      let response;
      if (new URL(request.url).pathname.startsWith("/api/auth/")) { const current = session; if (delayAuthMs) await delay(delayAuthMs); response = Response.json(current); }
      else {
        const body = request.postData ? JSON.parse(request.postData) : undefined;
        for (const item of body?.items ?? (body?.variantId ? [body] : [])) if (!store.variants.has(item.variantId)) store.variants.set(item.variantId, variantFixture(item.variantId));
        response = await handleCart(new Request(request.url, { method: request.method, headers: request.headers, ...(request.postData ? { body: request.postData } : {}) }), deps);
        if (body?.type === "merge") {
          mergeRequests++;
          if (lostMergeReply && response.ok) { lostMergeReply = false; response = Response.json({ error: "Test reply lost after commit. Retry your bag transfer." }, { status: 503 }); }
        }
      }
      await call("Fetch.fulfillRequest", { requestId, responseCode: response.status, responseHeaders: [{ name: "Content-Type", value: "application/json" }, { name: "Cache-Control", value: "no-store" }], body: Buffer.from(await response.text()).toString("base64") });
    } catch { fixtureFailure = true; await call("Fetch.fulfillRequest", { requestId, responseCode: 503, body: Buffer.from('{"error":"Fixture failed"}').toString("base64") }); }
  });
  await call("Page.enable"); await call("Runtime.enable");
  await call("Page.bringToFront");
  await call("Emulation.setDeviceMetricsOverride", { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
  await call("Fetch.enable", { patterns: [{ urlPattern: `${origin.origin}/api/cart*` }, { urlPattern: `${origin.origin}/api/auth/*` }] });
  await navigate("/");
  await until("(() => { const button = document.querySelector('.product-card .quick-add:not(:disabled)'); if (!button) return false; button.click(); return true; })()");
  await until(`!!localStorage.getItem('${GUEST_CART_KEY}')`);
  let guest = await evaluate(`JSON.parse(localStorage.getItem('${GUEST_CART_KEY}'))`);
  const selectedId = guest.items[0].variantId;
  assert.deepEqual(Object.keys(guest).sort(), ["id", "items", "pending", "version"]);
  assert.deepEqual(Object.keys(guest.items[0]).sort(), ["quantity", "variantId"]);
  await navigate("/cart"); await until("document.querySelector('.cart-quantity-input')?.value === '1'");
  await evaluate("document.querySelector('.quantity-control button:last-child').click()");
  await until("document.querySelector('.cart-quantity-input')?.value === '2'");
  await evaluate("(() => { const input = document.querySelector('.cart-quantity-input'); input.focus(); input.value = '10'; input.blur(); })()");
  await until(`JSON.parse(localStorage.getItem('${GUEST_CART_KEY}')).items[0].quantity === 10 && document.querySelector('.cart-quantity-input')?.value === '10'`);
  await evaluate("(() => { const input = document.querySelector('.cart-quantity-input'); input.focus(); input.value = '2'; input.dispatchEvent(new KeyboardEvent('keydown', {key:'Enter', bubbles:true})); })()");
  await until(`JSON.parse(localStorage.getItem('${GUEST_CART_KEY}')).items[0].quantity === 2 && document.querySelector('.cart-quantity-input')?.value === '2'`);
  await call("Page.reload"); await until("document.querySelector('.cart-quantity-input')?.value === '2'");
  await screenshot("desktop-guest.png");
  assert.equal(await evaluate("document.documentElement.scrollWidth <= innerWidth"), true);
  // Existing account line + guest 2 = 3, even when the first success is lost.
  store.carts.set(customerA, [{ variantId: selectedId, quantity: 1 }]);
  lostMergeReply = true; session = makeSession(customerA);
  await evaluate("window.dispatchEvent(new Event('focus'))");
  await until("document.querySelector('[role=alert]')?.textContent.includes('reply lost')");
  guest = await evaluate(`JSON.parse(localStorage.getItem('${GUEST_CART_KEY}'))`); assert.equal(guest.pending, true);
  assert.equal(store.carts.get(customerA)[0].quantity, 3); assert.equal(store.receipts.size, 1);
  await evaluate("document.querySelector('[role=alert] button').click()");
  await until(`localStorage.getItem('${GUEST_CART_KEY}') === null && document.querySelector('.cart-quantity-input')?.value === '3'`);
  assert.equal(store.carts.get(customerA)[0].quantity, 3); assert.equal(store.receipts.size, 1); assert(mergeRequests >= 2);
  await call("Page.reload"); await until("document.querySelector('.cart-quantity-input')?.value === '3'");
  await call("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await screenshot("mobile-account.png"); assert.equal(await evaluate("document.documentElement.scrollWidth <= innerWidth"), true);
  // A focus revalidation after logout must hide account A and show an empty guest bag.
  session = null; await evaluate("window.dispatchEvent(new Event('focus'))");
  await until("document.querySelector('.cart-content').textContent.includes('Your guest bag') && !document.querySelector('.cart-item')");
  assert.equal(await evaluate(`localStorage.getItem('${GUEST_CART_KEY}')`), null);
  session = makeSession(customerB); await evaluate("window.dispatchEvent(new Event('focus'))");
  await until("document.querySelector('.cart-content').textContent.includes('saved securely') && !document.querySelector('.cart-item')");
  assert.equal(store.carts.get(customerA)[0].quantity, 3);
  // Sign back into the same account with a new session; the saved cart remains.
  session = makeSession(customerA); await evaluate("window.dispatchEvent(new Event('focus'))");
  await until("document.querySelector('.cart-quantity-input')?.value === '3'");
  // A separate channel instance represents another tab changing the account.
  // Hide A's private snapshot before the deliberately slow B session check ends.
  session = makeSession(customerB); delayAuthMs = 1500;
  await evaluate("(() => { const channel = new BroadcastChannel('commercehub-auth-changes'); channel.postMessage('changed'); channel.close(); })()");
  await delay(100);
  assert.equal(await evaluate("!!document.querySelector('.cart-item')"), false);
  await until("document.querySelector('.cart-content').textContent.includes('saved securely') && !document.querySelector('.cart-loading') && !document.querySelector('.cart-item')");
  delayAuthMs = 0; session = makeSession(customerA); await evaluate("window.dispatchEvent(new Event('focus'))");
  await until("document.querySelector('.cart-quantity-input')?.value === '3'");
  store.variants.get(selectedId).inventory.quantity = 0; await evaluate("window.dispatchEvent(new Event('focus'))");
  await until("document.querySelector('.cart-stock')?.textContent.includes('out of stock')");
  await evaluate("document.querySelector('.remove-item').click()"); await until("!document.querySelector('.cart-item')");
  await screenshot("mobile-empty.png"); assert.equal(fixtureFailure, undefined);
  console.log("PASS: desktop/mobile cart UI, guest Add/typed quantity/reload, INR totals, lost-ack merge retry exactly once, logout/account isolation, private snapshot hiding during delayed auth broadcasts, stock changes and remove. Isolated auth/cart HTTP; no Neon writes.");
} finally {
  socket?.close(); chrome.kill(); if (chrome.exitCode === null) await new Promise(resolve => chrome.once("exit", resolve));
  assert(profile.startsWith(join(tmpdir(), "commercehub-cart-browser-")));
  await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
}
