// Prepare locally only. A public HTTPS tunnel requires separate authorization.
import { createServer } from "node:http";
import { pathToFileURL } from "node:url";
import { LOCAL_E2E_ORIGIN } from "./payment-e2e-policy.mjs";
export async function relayWebhook(request, send = fetch) {
  const url = new URL(request.url);
  if (url.pathname !== "/api/payments/webhook" || url.search) return new Response(null, { status: 404 });
  if (request.method !== "POST") return new Response(null, { status: 405 });
  const signature = request.headers.get("x-razorpay-signature") ?? "";
  if (!/^[a-f0-9]{64}$/i.test(signature)) return new Response(null, { status: 401 });
  if (Number(request.headers.get("content-length")) > 65536) return new Response(null, { status: 413 });
  const reader = request.body?.getReader();if (!reader) return new Response(null, { status: 400 });
  const chunks = [];let size = 0;
  try { while (true) { const part = await reader.read();if (part.done) break;size += part.value.length;if (size > 65536) { await reader.cancel();return new Response(null, { status: 413 }); }chunks.push(Buffer.from(part.value)); } }
  finally { reader.releaseLock(); }
  return send(LOCAL_E2E_ORIGIN + "/api/payments/webhook", { method: "POST", redirect: "error", signal: AbortSignal.timeout(30000), headers: { "Content-Type": "application/json", "x-razorpay-signature": signature, "x-razorpay-event-id": request.headers.get("x-razorpay-event-id") ?? "" }, body: Buffer.concat(chunks) });
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  let started = Date.now(), count = 0;
  const server = createServer(async (req, res) => {
    try {
      if (Date.now() - started > 60000) { started = Date.now();count = 0; }
      if (++count > 120) { res.writeHead(429, { "Retry-After": "60" });res.end();return; }
      if (req.url !== "/api/payments/webhook" || req.method !== "POST") { res.writeHead(404);res.end();return; }
      const chunks = [];let size = 0;
      for await (const chunk of req) { size += chunk.length;if (size > 65536) { res.writeHead(413);res.end();return; }chunks.push(chunk); }
      const request = new Request("http://127.0.0.1:3820/api/payments/webhook", { method: "POST", headers: { "Content-Type": "application/json", "x-razorpay-signature": req.headers["x-razorpay-signature"] ?? "", "x-razorpay-event-id": req.headers["x-razorpay-event-id"] ?? "" }, body: Buffer.concat(chunks) });
      const response = await relayWebhook(request);res.writeHead(response.status, { "Content-Type": "application/json", "Cache-Control": "no-store" });res.end(Buffer.from(await response.arrayBuffer()));
    } catch { if (!res.headersSent) res.writeHead(503);res.end(); }
  });
  server.requestTimeout = 15000;server.headersTimeout = 10000;
  server.listen(3820, "127.0.0.1", () => console.log(JSON.stringify({ localRelay: "http://127.0.0.1:3820/api/payments/webhook", externallyAccessible: false, publicExposureAuthorized: false })));
}
