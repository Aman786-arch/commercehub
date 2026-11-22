
export class PaymentRequestError extends Error {
  constructor(
    message: string,
    public readonly status: number
  ) {
    super(message);
  }
}

const MAX_BODY_BYTES = 4096;

export function validatePaymentOrigin(request: Request, expectedOrigin: string = new URL(request.url).origin): void {
  const origin = request.headers.get("origin");

  if (!origin || origin !== expectedOrigin || new URL(request.url).origin !== expectedOrigin ||
      ["cross-site", "same-site"].includes(request.headers.get("sec-fetch-site") ?? "")) {
    throw new PaymentRequestError("Forbidden.", 403);
  }
}

export async function readPaymentJson(
  request: Request
): Promise<unknown> {
  const contentType = request.headers.get("content-type");

  if (
    !contentType ||
    !/^application\/json(?:\s*;|$)/i.test(contentType)
  ) {
    throw new PaymentRequestError("JSON required.", 415);
  }
  const length = request.headers.get("content-length");
  if (length !== null && (!/^\d+$/.test(length) || Number(length) > MAX_BODY_BYTES)) throw new PaymentRequestError("Request body too large.", 413);

  const reader = request.body?.getReader();

  if (!reader) {
    throw new PaymentRequestError("Missing request body.", 400);
  }

  const chunks: Uint8Array[] = [];
  let size = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();

      if (done) break;

      size += value.byteLength;

      if (size > MAX_BODY_BYTES) {
        await reader.cancel();
        throw new PaymentRequestError(
          "Request body too large.",
          413
        );
      }

      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  if (size === 0) {
    throw new PaymentRequestError("Missing request body.", 400);
  }

  const bytes = new Uint8Array(size);
  let offset = 0;

  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }

  try {
    return JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(bytes)
    ) as unknown;
  } catch {
    throw new PaymentRequestError("Invalid JSON.", 400);
  }
}
