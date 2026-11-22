// Real presentation components + built styles in a static, isolated fixture.
// Also checks anonymous protection on the actual checkout/order routes.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { CheckoutFields } from "../src/components/checkout-fields.tsx";
import { OrderSummary } from "../src/components/order-summary.tsx";
import { MemoryOrderStore } from "../src/lib/orders/test-store.ts";
import { priceCheckout } from "../src/lib/orders/pricing.ts";
import { variantId } from "../src/lib/cart/test-store.ts";
globalThis.React = React;
const origin = new URL(process.argv[2] ?? "http://127.0.0.1:3010");
assert(origin.protocol === "http:" && ["localhost", "127.0.0.1"].includes(origin.hostname));
const template = await (await fetch(new URL("/login", origin))).text();
const links = template.match(/<link[^>]*rel="stylesheet"[^>]*>/g) ?? [];
const htmlClass = template.match(/<html[^>]*class="([^"]*)"/)?.[1] ?? "";
assert(/^[\w -]*$/.test(htmlClass));
assert(links.length, "Use a built/running local Next.js app for its actual styles");
const store = new MemoryOrderStore();
const quote = priceCheckout("fixture", [{ variantId, quantity: 2 }], [...store.variants.values()]);
const el = React.createElement;
const page = renderToStaticMarkup(el("main", { className: "container commerce-page" },
  el("nav", { className: "commerce-nav" }, el("strong", null, "commercehub."), el("div", null, "Bag · Orders · Account")),
  el("header", { className: "commerce-heading" }, el("p", { className: "eyebrow" }, "ONE STEP CLOSER"), el("h1", null, "Make it yours."), el("p", null, "Create a pending order. No payment will be taken and stock is not reserved.")),
  el("div", { className: "checkout-grid" }, el("form", { method: "post", className: "commerce-panel auth-form" }, el(CheckoutFields, { contactEmail: "fixture@example.test", addresses: [], addressId: "", onAddressChange() {}, disabled: false }), el("button", { type: "button", className: "button button-dark" }, "Create pending order")), el(OrderSummary, { quote }))));
const profile = await mkdtemp(join(tmpdir(), "commercehub-checkout-browser-"));
const chrome = spawn(process.env.CHROME_PATH ?? "C:/Program Files/Google/Chrome/Application/chrome.exe", ["--headless=new", "--disable-gpu", "--no-first-run", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "about:blank"], { windowsHide: true, stdio: ["ignore", "ignore", "pipe"] });
let socket;
try {
  const endpoint = await new Promise((resolve, reject) => { let output = ""; const timer = setTimeout(() => reject(new Error("Chrome startup timeout")), 15000); chrome.on("error", reject); chrome.stderr.on("data", data => { output += data; const match = output.match(/DevTools listening on (ws:\/\/[^\s]+)/); if (match) { clearTimeout(timer); resolve(match[1]); } }); });
  const debug = new URL(endpoint); debug.protocol = "http:";
  const targets = await (await fetch(`${debug.origin}/json/list`)).json(); socket = new WebSocket(targets.find(target => target.type === "page").webSocketDebuggerUrl);
  await new Promise(resolve => socket.addEventListener("open", resolve, { once: true })); let id = 0; const pending = new Map(); const listeners = new Map();
  const call = (method, params = {}) => new Promise((resolve, reject) => { const current = ++id; pending.set(current, { resolve, reject }); socket.send(JSON.stringify({ id: current, method, params })); });
  socket.addEventListener("message", event => { const message = JSON.parse(event.data); if (message.id) { const waiter = pending.get(message.id); pending.delete(message.id); if (message.error) waiter?.reject(new Error(message.error.message)); else waiter?.resolve(message.result); } else listeners.get(message.method)?.(message.params); });
  const evaluate = async expression => { const result = await call("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }); if (result.exceptionDetails) throw new Error("Browser evaluation failed"); return result.result.value; };
  const until = async expression => { for (let i = 0; i < 240; i++) { try { if (await evaluate(expression)) return; } catch { /* document replacement */ } await delay(100); } throw new Error("Browser guard or layout check timed out"); };
  await call("Page.enable"); await call("Runtime.enable"); await call("Page.bringToFront");
  listeners.set("Fetch.requestPaused", async ({ requestId, request }) => {
    const path = new URL(request.url).pathname;
    const fixture = !path.startsWith("/api/");
    const body = fixture ? `<!DOCTYPE html><html class="${htmlClass}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${links.join("")}</head><body>${page}</body></html>` : JSON.stringify(path.startsWith("/api/auth/") ? null : path.startsWith("/api/cart") ? { cart: { items: [], totals: [] } } : { error: "Unauthenticated fixture" });
    await call("Fetch.fulfillRequest", { requestId, responseCode: fixture || path.startsWith("/api/auth/") || path.startsWith("/api/cart") ? 200 : 401, responseHeaders: [{ name: "Content-Type", value: fixture ? "text/html" : "application/json" }], body: Buffer.from(body).toString("base64") });
  });
  await call("Fetch.enable", { patterns: [{ urlPattern: `${origin.origin}/api/*` }, { urlPattern: `${origin.origin}/__checkout-layout-fixture` }] });
  // Real server routes, no forged auth/session and no database writes.
  for (const path of ["/checkout", "/orders", "/orders/10000000-0000-4000-8000-000000000001"]) {
    await call("Page.navigate", { url: new URL(path, origin).href }); await until("location.pathname === '/login'");
  }
  for (const width of [1440, 390]) {
    await call("Emulation.setDeviceMetricsOverride", { width, height: width === 390 ? 844 : 1000, deviceScaleFactor: 1, mobile: width === 390 });
    await call("Page.navigate", { url: new URL("/__checkout-layout-fixture", origin).href }); await until("!!document.querySelector('.checkout-grid') && document.styleSheets.length > 0");
    await evaluate("Array.from(document.images).forEach(image => { image.loading = 'eager'; })");
    await until("Array.from(document.images).every(image => image.complete && image.naturalWidth > 0)");
    assert.equal(await evaluate("document.documentElement.scrollWidth <= innerWidth"), true);
    assert.equal(await evaluate("document.querySelector('form').method"), "post");
    assert.equal(await evaluate("document.querySelector('[name=contactPhone]').required"), true);
    assert.equal(await evaluate("document.querySelector('[name=country]').options.length"), 5);
    assert.equal(await evaluate("document.querySelector('.order-total').textContent.includes('INR') && document.querySelector('.order-total').textContent.includes('258')"), true);
    const capture = await call("Page.captureScreenshot", { format: "png", captureBeyondViewport: true }); await mkdir(".local/checkout-qa", { recursive: true }); await writeFile(join(".local/checkout-qa", `${width}.png`), Buffer.from(capture.data, "base64"));
  }
  console.log("PASS: actual anonymous checkout/order route protection; desktop/mobile checkout presentation, address/contact controls and INR summary using real components/styles. Static fixture only: no order submissions, real users, payments or database writes.");
} finally { socket?.close(); chrome.kill(); if (chrome.exitCode === null) await new Promise(resolve => chrome.once("exit", resolve)); assert(profile.startsWith(join(tmpdir(), "commercehub-checkout-browser-"))); await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 }); }
