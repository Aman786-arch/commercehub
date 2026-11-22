# Email verification with a six-digit OTP

CommerceHub uses the installed Better Auth 1.7.25 email-OTP plugin with the existing `Verification`, `User.emailVerified`, and `AuthThrottle` models. **No new migration is required, generated, or applied.** Existing auth/catalog records and real environment files are not rewritten. The existing auth foundation must already be installed and configured for manual end-to-end testing; this feature does not apply its earlier migration for you.

## Customer flow

1. A newly registered customer receives an email verification OTP. Registration goes to `/login` with a generic confirmation, without auto-login. Duplicate registrations return the same generic response and do not trigger another email.
2. Password login still returns to `/`, even for an unverified email. This feature does not introduce a new login gate or change sessions/passwords.
3. Use the nonblocking storefront reminder, open **Account → Not verified — verify your email**, or visit `/verify-email` after signing in. Unverified authenticated customers remain signed in.
4. Enter the latest six-digit code. Successful verification sets `emailVerified` on that same customer, refreshes session/server state, hides the reminder and returns to `/`. It does not issue a new session or alter the password.
5. Signed-in customers can request another code. Anonymous users are redirected to login by the page and receive `401` from the API.

## Exact local delivery/testing steps (PowerShell)

For **real Gmail inbox delivery**, follow [Gmail SMTP setup](gmail-smtp.md). It uses the existing SMTP transport and private `.env.local` app-password configuration for both verification and passwordless sign-in. The file mailbox instructions below remain available for isolated development testing.

No paid email service, SMTP server, or Docker is needed. From the CommerceHub project root, with the existing database/auth configuration already working:

```powershell
# Optional: make the default development email mode explicit for this terminal.
$env:EMAIL_TRANSPORT = "file"
npm.cmd run dev
```

Keep the server running. In the browser, register a fresh local test customer (for example `local-customer@example.test`) using a unique password. The local transport captures the email rather than contacting that address. Sign in, then open Account → Verify your email.

In a second PowerShell terminal **at the project root**, inspect the newest captured email:

```powershell
$capturedMail = Get-ChildItem -LiteralPath .local/mail -Filter *.json |
  Sort-Object LastWriteTime -Descending |
  Select-Object -First 1
Get-Content -LiteralPath $capturedMail.FullName -Raw |
  ConvertFrom-Json |
  Format-List to, subject, text
```

Check the `to` address and enter the code from `text` within five minutes. Initial delivery runs after the registration response; allow a moment for the file to appear. If it expires, request another code after the 60-second cooldown and inspect the newest matching message. Duplicate registration deliberately produces no new message; use login/resend for an existing customer.

The mailbox is `.local/mail/*.json`, outside `public/`, with random filenames and restrictive creation permissions where supported. It is Git-ignored and has **no HTTP inbox or code-retrieval API**. The files intentionally contain the email's plaintext code, as an email message must; keep this developer mailbox private and do not publish or attach it to reports. Nothing prints codes or recipient addresses to server logs. Windows filesystem permissions inherit the local user's directory ACLs.

The OTP input accepts leading zeroes. Five incorrect verification attempts exhaust a code. Resend requires at least 60 seconds and is capped at five verification emails per address per hour, including initial registration delivery. Requesting a new code uses a new random code; older records cannot be used to bypass the latest code or replay a consumed one.

## Production delivery

Set these values yourself in the deployment environment/secret store. `.env.example` contains placeholders only; no real secrets were changed:

```text
EMAIL_TRANSPORT=smtp
EMAIL_FROM=<bare-sender-email-address>
SMTP_HOST=<smtp-host>
SMTP_PORT=587
SMTP_USER=<smtp-username>
SMTP_PASSWORD=<smtp-password>
```

Port 587 requires STARTTLS; port 465 uses implicit TLS. Certificate verification is enabled. There is no fallback to file/console delivery in production: `EMAIL_TRANSPORT=file` is rejected, and missing SMTP configuration fails delivery. Nodemailer is the only new runtime dependency; its TypeScript declarations are a development dependency. No provider account or cloud service is created.

Registration delivery uses Next.js `after()` so SMTP latency does not reveal whether an address was newly registered. The runtime keeps the scheduled job alive after the response; deployment duration limits must allow the bounded SMTP operation to complete. This is not a durable external email queue. Registration keeps a generic success response on delivery failure and emits only a fixed, sanitized server diagnostic; the signed-in customer can retry through resend. Authenticated resend waits for delivery and returns generic `503` on failure (never SMTP/credential details). A failed send still consumes its cooldown/budget to prevent mail-service hammering.

## Storage and API security

- Codes are cryptographically generated, exactly six ASCII digits, and expire in **300 seconds**. Stored values are **HMAC-SHA-256** with the server's existing auth secret and an email-verification purpose label, followed by the attempt counter. A database-only leak cannot cheaply enumerate the million possible plaintext codes without that secret. Codes are never stored plaintext in `Verification`.
- Better Auth atomically consumes verification records before comparing a guess and leaves successful codes consumed. Wrong guesses increment the attempt count without extending expiry. It consumes the latest record and invalidates stale records for the identifier. The plugin's five-attempt limit is backed by a separate persistent per-customer five-checks-per-five-minutes limiter.
- Existing atomic PostgreSQL `AuthThrottle` storage enforces cooldown, hourly send budget, verification attempts, and the library's endpoint/IP limits. Direct server OTP sends explicitly consume the same limits; they do not rely on the library's HTTP-only rate limiter.
- Only `POST /api/auth/email-otp/send-verification-otp` and `/email-otp/verify-email` are added to the public auth allowlist. Both retain exact-origin JSON CSRF checks and bounded request bodies. Session identity determines the email; caller-supplied email/user IDs/types are ignored. Resend cannot target another account or trigger password-recovery/sign-in email.
- Anonymous email-verification requests get `401`. Invalid, expired, exhausted, and replayed codes get generic failures; no account/profile payload, OTP, or session token appears in responses. Public create/get/check-OTP, password recovery, and email-change endpoints remain blocked. The separate [passwordless login flow](auth-navigation-and-otp-login.md) accepts existing verified accounts only and cannot promote unverified accounts.
- Existing Argon2id hashing, password login, logout/revocation, cookie flags, account protection, and homepage success redirects remain intact. Verification alone does not grant a login or privileged role. Cookie-cache reads are disabled, so the account page observes the verified flag from the server.
- Private delivery errors are tracked in request-local async context because Better Auth catches delivery callback exceptions internally. There is no cross-request global error flag.

## Automated tests

```powershell
npm.cmd run test:auth
npm.cmd run test:auth:production
npm.cmd run test:catalog
npm.cmd run lint
npm.cmd run typecheck
npm.cmd run build
```

The security suites use the real installed plugin, Argon2id, isolated in-memory auth data, a test transport, and a temporary local mailbox. They cover delivery after registration, duplicate privacy, deferred jobs, secure stored hashes, correct verification, expiry, replay/concurrent consumption, incorrect codes, attempt exhaustion, cooldown/hourly limits, authenticated ownership/CSRF, delivery failure/recovery, and production file-transport refusal/TLS settings. No test sends to a real recipient or rewrites PostgreSQL auth records. SMTP wire delivery and full PostgreSQL OTP integration require the owner's configured development setup; they are not claimed from memory-adapter tests.

## Changed files

- `src/lib/auth/factory.ts`: installed OTP plugin, hashing, send/check policy, registration scheduling.
- `src/lib/auth/server.ts`: runtime transport and Next.js post-response scheduling.
- `src/lib/auth/http.ts`, `src/app/api/auth/[...all]/route.ts`: authenticated OTP endpoints and generic error handling.
- `src/lib/auth/email.ts`: local mailbox and configurable TLS SMTP transport.
- `src/lib/auth/otp.test.ts`, `auth.test.ts`: OTP tests and adapted existing fixtures.
- `src/components/verify-email-form.tsx`, `src/app/verify-email/page.tsx`: protected verification UI.
- `src/app/account/page.tsx`, `src/app/register/page.tsx`, `src/components/storefront.tsx`: verification links and accurate copy.
- `.gitignore`, `.env.example`: private-mailbox exclusion and placeholder email configuration.
- `package.json`, `package-lock.json`, `scripts/test-auth-production.mjs`: dependency and test registration.
- `README.md`, `docs/authentication.md`, `docs/email-verification.md`: flow, security, and exact local instructions.

Reference: [Better Auth email OTP plugin](https://better-auth.com/docs/plugins/email-otp). The installed implementation was also inspected for atomic consumption, hashing, and delivery error behavior.
