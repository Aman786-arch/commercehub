// Browser automation is local-only. Provider Checkout stays real and unmocked.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFile, mkdtemp, writeFile, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { LOCAL_E2E_ORIGIN } from "./payment-e2e-policy.mjs";
const output = new URL("../.local/payment-e2e/", import.meta.url);
const config = JSON.parse(await readFile(new URL("environment-private.json", output), "utf8"));
const profile = await mkdtemp(join(tmpdir(), "commercehub-payment-e2e-"));
const chrome = spawn("C:/Program Files/Google/Chrome/Application/chrome.exe", ["--headless=new", "--no-first-run", "--no-default-browser-check", "--disable-extensions", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "about:blank"], { windowsHide: true, stdio: ["ignore", "ignore", "pipe"] });
let socket, stage = "startup", id = 0;
const pending = new Map(), dialogs = [], exceptions = [], contexts = new Map();
try {
  const endpoint = await new Promise((done, reject) => {
    const timer = setTimeout(() => reject(Error("CHROME_STARTUP_TIMEOUT")), 20000);let data = "";
    chrome.once("error", reject);chrome.stderr.on("data", b => { data += b;const m = data.match(/DevTools listening on (ws:\/\/\S+)/);if (m) { clearTimeout(timer);done(m[1]); } });
  });
  const debug = new URL(endpoint);debug.protocol = "http:";
  const pages = await (await fetch(debug.origin + "/json/list")).json();
  const pageSocket = pages.find(p => p.type === "page").webSocketDebuggerUrl;
  socket = new WebSocket(pageSocket);
  await new Promise(done => socket.addEventListener("open", done, { once: true }));
  const call = (method, params = {}) => new Promise((resolve, reject) => {
    const requestId = ++id;const timer = setTimeout(() => { pending.delete(requestId);reject(Error("CDP_TIMEOUT_" + method)); }, 20000);
    pending.set(requestId, { resolve: r => { clearTimeout(timer);resolve(r); }, reject: e => { clearTimeout(timer);reject(e); } });
    socket.send(JSON.stringify({ id: requestId, method, params }));
  });
  socket.addEventListener("message", async e => {
    const m = JSON.parse(e.data);
    if (m.id) { const p = pending.get(m.id);pending.delete(m.id);if (m.error) p?.reject(Error("CDP_PROTOCOL_REJECTED"));else p?.resolve(m.result); }
    else if (m.method === "Page.javascriptDialogOpening") { dialogs.push(m.params.type);await call("Page.handleJavaScriptDialog", { accept: false }).catch(() => {}); }
    else if (m.method === "Runtime.exceptionThrown") exceptions.push("BROWSER_EXCEPTION");
    else if (m.method === "Runtime.executionContextCreated") contexts.set(m.params.context.id, { id: m.params.context.id, origin: m.params.context.origin });
    else if (m.method === "Fetch.requestPaused") {
      const u = new URL(m.params.request.url);
      const allowed = u.origin === LOCAL_E2E_ORIGIN || (u.protocol === "https:" && (u.hostname === "razorpay.com" || u.hostname.endsWith(".razorpay.com")));
      await call(allowed ? "Fetch.continueRequest" : "Fetch.failRequest", { requestId: m.params.requestId, ...(allowed ? {} : { errorReason: "BlockedByClient" }) }).catch(() => {});
    }
  });
  // Geometry/control reads are synchronous; never await an arbitrary page promise.
  const evaluate = async expression => {
    const r = await call("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: false });
    assert(!r.exceptionDetails, "BROWSER_EVALUATION_REJECTED");return r.result.value;
  };
  const until = async expression => { for (let n = 0; n < 90; n++) { if (await evaluate(expression)) return;await delay(500); }throw Error("BROWSER_STATE_TIMEOUT"); };
  await call("Page.enable");await call("Runtime.enable");await call("Fetch.enable", { patterns: [{ urlPattern: "*" }] });
  await call("Emulation.setDeviceMetricsOverride", { width: 1280, height: 1000, deviceScaleFactor: 1, mobile: false });
  stage = "local-page";await call("Page.navigate", { url: LOCAL_E2E_ORIGIN });await until("!!document.querySelector('#login')?.onsubmit");
  await evaluate(`(()=>{document.querySelector('[name=email]').value=${JSON.stringify(config.email)};document.querySelector('[name=password]').value=${JSON.stringify(config.password)};setTimeout(()=>document.querySelector('#login').requestSubmit(),0);return true})()`);
  stage = "authenticated-session";await until("!document.querySelector('#create').disabled || !document.querySelector('#pay').disabled");
  stage = "application-order";
  if (await evaluate("document.querySelector('#pay').disabled")) { await evaluate("setTimeout(()=>document.querySelector('#create').click(),0);true");await until("!document.querySelector('#pay').disabled"); }
  stage = "real-provider-checkout";
  await until("typeof Razorpay==='function'");
  // Return before the provider's event handler runs, so dialogs/network/frames
  // cannot hold the CDP Runtime.evaluate response hostage.
  await evaluate("setTimeout(()=>document.querySelector('#pay').click(),0);true");
  await delay(8000);
  const screenshot = await call("Page.captureScreenshot", { format: "png" });
  await writeFile(new URL("application-checkout-private.png", output), Buffer.from(screenshot.data, "base64"));
  const tree = await call("Page.getFrameTree");
  const origins = t => [new URL(t.frame.url).origin, ...(t.childFrames ?? []).flatMap(origins)];
  const frameOrigins = [...new Set(origins(tree.frameTree))];
  await call("DOM.enable");
  const documentTree = await call("DOM.getDocument", { depth: -1, pierce: true });
  const nodes = [];
  function walk(n) { nodes.push(n);for (const c of [...(n.children ?? []), ...(n.shadowRoots ?? []), ...(n.contentDocument ? [n.contentDocument] : [])]) walk(c); }
  walk(documentTree.root);
  const controls = nodes.filter(n => n.nodeName === "INPUT").map(n => { const a = Object.fromEntries(Array.from({ length: (n.attributes ?? []).length / 2 }, (_, i) => [n.attributes[i * 2], n.attributes[i * 2 + 1]]));return { type: a.type, placeholder: a.placeholder, name: a.name }; });
  const report = { stage, authenticatedSession: true, applicationOrderCreated: true, checkoutFrameObserved: frameOrigins.some(o => o.includes("razorpay.com")), frameOrigins, providerControls: controls, dialogsDismissed: dialogs, exceptions: exceptions.length, captureVerified: false, manualProviderInteractionPending: true, tmpProfileOutsideOneDrive: true };
  await writeFile(new URL("application-browser.json", output), JSON.stringify(report, null, 2));console.log(JSON.stringify(report));
  // Follow-up interaction uses actual provider controls, never a forged callback.
  if (process.argv.includes("--hold")) {
    const stop = new URL("browser-stop", output);try { await unlink(stop); } catch (e) { if (e.code !== "ENOENT") throw e; }
    await writeFile(new URL("browser-connection-private.json", output), JSON.stringify({ pageSocket, browserEndpoint: endpoint }));
    for (let n = 0; n < 2400 && chrome.exitCode === null; n++) { try { await readFile(stop);break; } catch (e) { if (e.code !== "ENOENT") throw e; }await delay(500); }
  }
} catch (error) {
  const reason = /^(?:CDP_TIMEOUT_[A-Za-z.]+|CHROME_STARTUP_TIMEOUT|BROWSER_STATE_TIMEOUT|BROWSER_EVALUATION_REJECTED|CDP_PROTOCOL_REJECTED)$/.test(error.message) ? error.message : "DETAILS_SUPPRESSED";
  const report = { status: "BLOCKED", stage, reason, dialogsDismissed: dialogs, captureVerified: false };
  await writeFile(new URL("application-browser.json", output), JSON.stringify(report));console.log(JSON.stringify(report));process.exitCode = 1;
} finally { socket?.close();chrome.kill();for (const p of pending.values()) p.reject(Error("BROWSER_CLOSED")); }
