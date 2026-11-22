# Authentication navigation and passwordless login

## Findings and corrected flow

Registration and password login shared a homepage completion handler. Neither auth page checked existing sessions, the navbar had no session state, and email verification navigated to Account without refreshing shared state. These caused inconsistent destinations and stale verification prompts. Slow development hydration also exposed native default-GET form submission: authentication forms now explicitly use POST and disable their submit buttons until hydrated, preventing credential/code query strings from an early native submission.

Registration now stays unauthenticated (`autoSignIn: false`), replaces the route with `/login` once, and shows a generic confirmation there. Password and code login refresh the narrow session snapshot before replacing the route with `/` and refreshing server components. Server auth-page guards run behind Suspense after `connection()`; authenticated customers go directly to `/`, including unverified customers. Client revalidation handles restored auth pages without a second competing navigation. No response-controlled redirect URLs are followed.

Unverified customers may browse freely, use Account and open `/verify-email` while authenticated. The storefront reminder can be dismissed for the current sign-in session in browser memory. A different session ID makes it eligible again; a reload can also show it again. Verification refreshes the session snapshot and server components, removes the prompt, and returns to `/` without changing the existing session or password. Verified customers never see the reminder. Focus, pageshow, navigation and expiry revalidate session state. Expired protected-page sessions return to login; outages never call logout. The server remains the authority for every protected read.

## Passwordless policy

The pinned Better Auth 1.7.25 email-OTP plugin is reused with existing `Verification` and `AuthThrottle` tables. No schema changes, migration, dependency, new provider or secret are needed.

- `POST /api/auth/email-otp/request-sign-in` accepts a normalized email and returns the same generic response for verified, unverified and unknown accounts. Only existing verified accounts receive mail. Eligibility lookup/delivery run through Next.js `after()` in the application, after the public response, to avoid account-dependent SMTP timing. Delivery failures keep the generic response. This uses the existing file/SMTP transport, with a distinct sign-in subject.
- `POST /api/auth/sign-in/email-otp` accepts email and a six-digit OTP. Only verified existing customers can redeem it. The HTTP boundary checks eligibility, and a Better Auth before hook independently guards redemption. This is essential: the installed plugin would otherwise promote an unverified user and revoke unproven credentials/sessions. `disableSignUp` also prevents OTP registration. Failed requests never grant a session.
- Codes use a cryptographic random generator, expire in 300 seconds, and are atomically single-use with five allowed guesses. The existing HMAC storage format remains intact for outstanding verification codes; separate plugin identifiers bind sign-in and verification purposes. Neither raw codes nor returned library tokens are exposed through public responses or logs.
- Persistent address budgets enforce one send per 60 seconds, five sends per hour, and five redemption attempts per five minutes, including unknown/unverified addresses. Verification and sign-in have separate budgets. A persistent request bucket also caps code endpoints at 30 requests/minute per configured trusted IP, otherwise a shared bucket. Client cooldowns supplement these server limits; changing casing or spoofing untrusted forwarding headers does not bypass them.
- The installed OTP endpoint ignores `rememberMe`. A session-create database hook caps OTP sessions at the password flow's existing 24-hour lifetime; the guarded response removes only persistence attributes from the signed session cookie. HttpOnly, production Secure, SameSite=Lax, host-only scope and the library-generated cookie signature are preserved. Password login/logout remain unchanged.
- Exact-origin JSON CSRF checks, 8 KiB body limits, no-store responses, account isolation and existing production configuration checks remain in force. Client session metadata includes only the public customer, expiry and a non-secret session UUID; never a bearer token. Public OTP retrieval/checking, recovery and arbitrary account mutation remain blocked.

## Local manual test

Use the existing working development database and auth environment. Do not change credentials. Development defaults to private `.local/mail/*.json` delivery; no Docker or paid mail service is needed.

```powershell
npm.cmd run dev
```

1. Register a fresh test address with a 15–128 character passphrase. Confirm a success message at `/login`, no automatic sign-in, and no repeating redirects.
2. Sign in using the password. Confirm `/`, updated Account navigation, the nonblocking reminder, and that search/cart/favorites still work. Dismiss the reminder; browsing must remain available.
3. Open `/verify-email` directly or through Account. This must keep the session and show the verification form, without going to login.
4. In a second terminal at the project root, inspect the newest matching local message privately:

```powershell
$capturedMail = Get-ChildItem -LiteralPath .local/mail -Filter *.json |
  Sort-Object LastWriteTime -Descending | Select-Object -First 1
Get-Content -LiteralPath $capturedMail.FullName -Raw |
  ConvertFrom-Json | Format-List to, subject, text
```

5. Enter the verification code within five minutes. Confirm `/`, no reminder, and Account still accessible. Visit `/login` and `/register` while signed in; each must return to `/`. Exercise Back/Forward.
6. Log out, open `/login`, select **Sign in with email code**, and request a code for the verified address. Read the newest **sign-in** message as above. No authenticated session should exist yet. Enter its six digits and confirm `/`, updated navbar, no reminder and working Account.
7. Log out and try wrong, expired (>5 minutes) and reused codes. Five wrong checks should exhaust the attempt budget; immediate resend should be limited, and a new code after 60 seconds invalidates the old one. Unknown and unverified addresses show the same request copy and get no sign-in message. Unverified customers can still use passwords and then verify.
8. In another tab, log out; return to the first and focus it or use Back. Protected pages must require login, while public browsing remains available. A new unverified login session may show the reminder again.

Mailbox files intentionally contain plaintext email content; keep them private. No HTTP inbox exists. Production continues using the existing configured TLS SMTP transport, forbids file delivery, and has no fallback. `after()` is not a durable mail queue; bounded delivery must complete within hosting runtime limits. No live provider send is part of automated tests.

## Checks and their boundaries

```powershell
npm.cmd run test:auth
npm.cmd run test:auth:production
npm.cmd run test:catalog
npm.cmd run lint
npm.cmd run typecheck
npm.cmd run build
# With the app running locally and Google Chrome installed:
node scripts/test-auth-browser.mjs http://localhost:3000
```

Auth tests exercise the real installed Better Auth handler, Argon2id, memory adapter and test mail transports. They cover verification/session preservation, code login, production cookies and expiry policy, wrong/expired/replayed codes, attempt/send limits, unknown/unverified accounts, internal API guards, outages and CSRF. Pure navigation tests cover destination choices, refresh handoff and reminder visibility/dismissal/new sessions/expiry. Catalog tests cover existing DTO/filter/sort/price/cart behavior.

The Chrome browser script tests the actual application UI with intercepted auth responses; it does not create real PostgreSQL accounts, deliver email or prove a full PostgreSQL authentication round trip. It covers registration confirmation, password/OTP navigation, error retention, navbar refresh, auth-page redirect guards, reminder dismissal/new sessions/verified state, browser history and anonymous verification access. Server guard/security tests use the memory adapter; complete live verification is covered by the manual flow above. `CHROME_PATH` can override the executable location. The script accepts local HTTP servers only and removes only its own OS-temporary Chrome profile.

## Files for this change

- Navigation/session policy: `src/lib/auth/navigation.ts`, `form.ts`, `session.ts`; `src/components/customer-session.tsx`, `auth-entry.tsx`; `src/app/layout.tsx`, `page.tsx`, `login/page.tsx`, `register/page.tsx`.
- UI: `src/components/auth-form.tsx`, `verify-email-form.tsx`, `logout-button.tsx`, `verification-notice.tsx`, `header.tsx`, `storefront.tsx`, `use-hydrated.ts`; `src/app/globals.css`.
- OTP server/transport: `src/lib/auth/factory.ts`, `http.ts`, `email.ts`; `src/app/api/auth/[...all]/route.ts`.
- Tests/docs: `src/lib/auth/form.test.ts`, `otp.test.ts`, `scripts/test-auth-browser.mjs`; this guide, authentication/email-verification guides and README.

No Prisma schema/migration, real environment file, catalog record, authentication provider or payment plan is changed. Tests use isolated data; no migration, reset, commit, push or deployment is performed.
