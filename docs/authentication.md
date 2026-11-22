# Customer authentication

CommerceHub uses pinned **Better Auth 1.7.25** with its Prisma adapter and **Argon2id** password hashing. The installed library declares support for Next.js 16, React 19, and Prisma 7. The existing PostgreSQL/Prisma driver and catalog queries remain unchanged.

The authentication foundation migration was originally generated for owner review. The email-OTP feature reuses those existing tables and applies no migration or real-secret change. Account/API requests fail closed if the foundation or auth environment is unavailable. The storefront continues to load its catalog independently.

## Routes and behavior

- `/register`: customer name, email, and password form. Successful submissions replace the route with `/login` and display a generic registration confirmation, without logging the customer in. A new customer receives a verification OTP after the response. New and existing addresses get the same successful response and no identifying account payload; duplicate registration does not resend.
- `/login`: email/password login. All invalid credentials get the same `401` message. Success sets an opaque HttpOnly session cookie and returns to the storefront `/`; no token is returned to JavaScript. Both successful forms replace the history entry and refresh server state; failures preserve form input and do not navigate.
- `/account`: protected Server Component. It reads the actual session/database at request time inside Suspense, redirects anonymous visitors to `/login`, and returns no customer data when authentication is unavailable.
- `GET /api/account`: independently authorizes the request on the server; `401` for anonymous, `503` for unavailable authentication. Only the current session's customer is returned. Query/body user IDs and roles are never trusted.
- `POST /api/auth/sign-up/email`, `/sign-in/email`, `/sign-out`: strict JSON, exact-origin mutations. Logout revokes the current database session and clears cookies.
- `GET /api/auth/get-session`: narrow current-user response with non-secret session ID and expiry metadata for reminder dismissal and expiry checks; never a bearer token or account/password record.
- `/verify-email`: protected six-digit verification form. Signed-in customers can resend or verify only their own email through the two allowlisted `/api/auth/email-otp/` endpoints. See [email verification](email-verification.md) for limits and exact local delivery steps.

Authenticated visitors to `/login` and `/register` are redirected to `/` regardless of verification status. Passwordless sign-in for existing verified customers is available alongside passwords; see [auth navigation and OTP login](auth-navigation-and-otp-login.md). All other Better Auth endpoints are deliberately blocked by the route allowlist. Profile mutation, OAuth, email changes, password recovery, account deletion, and public OTP retrieval/checking remain disabled.

## Security decisions

### Passwords and identity

The maintained native `@node-rs/argon2` implementation hashes passwords as encoded **Argon2id**, with a random salt, 64 MiB memory, three iterations, one lane, and a 32-byte output. Parameters are stored in the encoded hash. The library verifies hashes; CommerceHub does not implement password cryptography.

Passwords must be 15–128 characters and contain no NUL. There are no composition requirements, silent truncation, password trimming, or case conversion. The server validates independently of browser constraints. Names are bounded to 100 characters. Email addresses are trimmed, lowercased, validated with common ASCII mailbox/domain rules, and limited to 254 characters (local part 64). Plus-addressing is preserved; provider-specific dot/alias rewriting is not performed. Internationalized/quoted mailboxes are intentionally not supported yet.

The database has a unique email plus a CHECK requiring normalized lowercase/trimmed values. Password hashes live in the library's credential `Account`, separate from the `User` profile. Client-supplied `emailVerified`, roles, IDs, callback URLs, and extra signup fields are discarded.

### Sessions and authorization

Sessions are opaque random, signed identifiers validated against PostgreSQL. The general configured lifetime is seven days, but the current login sends `rememberMe: false`, which Better Auth 1.7.25 maps to a 24-hour server expiry and a browser-session cookie. Cookie caching is disabled; protected reads check the database and expiry, and do not renew sessions while rendering Server Components. A new login creates a fresh token; logout revokes the current session. Other devices' sessions are not automatically revoked by a single-device logout. Email verification does not alter this policy or create a new session.

Production requires an explicit HTTPS application origin and a separately supplied random secret of at least 32 characters. Production cookies are `__Secure-commercehub.session`, `HttpOnly`, `Secure`, `SameSite=Lax`, `Path=/`, and host-only (no Domain). Local HTTP development uses `commercehub.session`; it is still HttpOnly/SameSite=Lax. Better Auth supplies the secure prefix automatically. No fallback/test secret is used in application code.

`src/lib/auth/server.ts` and `session.ts` are protected by `server-only`. Session responses are `private, no-store` and vary by Cookie. The account page's user content is request-time behind Suspense, never in a cached static shell. Login/logout navigation refreshes the router. The DAL returns only ID, name, email, and verification status. Every future protected API/action must call the DAL independently; hiding a link or testing for cookie existence is not authorization.

### CSRF and request hardening

Every mutation requires an exact configured Origin, JSON Content-Type, and non-cross-site Fetch Metadata. Missing/null origins, sibling origins, and simple form submissions are refused before authentication. Better Auth's own origin/CSRF checks remain enabled as an additional layer. No GET endpoint performs signup/login/logout. Requests are read with an 8 KiB limit even without Content-Length. Callback URLs are not accepted, so there is no client-controlled post-login redirect.

Raw library errors, duplicate-account payloads, passwords, connection details, and session tokens are never returned in public JSON. Auth logging is disabled to prevent upstream errors from printing personal data. Better Auth's enumeration defense runs a password hash for duplicate signup/unknown-login paths; CommerceHub also returns fixed signup and invalid-login payloads. This reduces common enumeration signals; it is not a claim of mathematically identical network/database timing.

### Brute-force defenses

The wrapper limits each normalized email and operation to **five attempts per 15 minutes**, regardless of whether the account exists. Better Auth also limits endpoint/IP traffic (login 20/minute, signup 10/minute, other enabled auth paths 120/minute). Limits are enabled in development and production. Successful attempts also consume a slot, avoiding existence-dependent counters. Responses include Retry-After. Rate limits are temporary, not permanent account locks.

All counters live in PostgreSQL `AuthThrottle`. One parameterized `INSERT ... ON CONFLICT DO UPDATE ... RETURNING` atomically resets/increments/checks a bucket. It works across processes; no in-memory production fallback exists. Missing/unavailable throttle storage fails closed. Keys are secret-keyed HMACs instead of raw email addresses or IPs. Tests use an isolated in-memory adapter/counter only; that adapter is never selected by application code.

Customer forms must continue to use the guarded HTTP boundary. Better Auth's direct server `auth.api` methods bypass HTTP rate limiting; do not introduce server-side signup/login callers without the same validation, origin policy, generic responses, and throttle. Direct OTP delivery helpers consume persistent limits explicitly; session authorization uses read-only direct API calls.

By default **no forwarded IP header is trusted**. Next.js does not expose a reliable direct socket address here, so the library uses a conservative shared per-path bucket when no trusted IP is available. This is intentionally less available than trusting spoofable `X-Forwarded-For`. For a later deployment, configure `AUTH_TRUSTED_IP_HEADER` only behind a trusted reverse proxy that overwrites it and prevents direct server access. This is required operational review before public rollout; no proxy/cloud service was created. Distributed per-email throttles remain in force regardless of IP headers.

Before production rollout, plan retention for expired sessions, verification records, and old throttle buckets. No cleanup job or data deletion was run in this task.

## Migration review and activation

Review `prisma/migrations/20261117010000_customer_auth/migration.sql`. It was generated offline using the saved pre-auth Prisma schema and the new schema, then supplemented with normalization/throttle CHECK constraints and a transaction. It adds only:

| Model | Purpose |
| --- | --- |
| User | Unique normalized email, display name, verification flag, timestamps |
| Session | Unique token, user foreign key, expiry, request metadata |
| Account | Library credential/provider record, encoded password hash, future provider fields |
| Verification | Expiring, purpose-identified verification/OTP/recovery foundation |
| AuthThrottle | Atomic shared counters, HMAC key, reset time |

There are no catalog-table changes or catalog UPDATE/DELETE statements. Session/account foreign keys cascade only when a User is explicitly deleted. The SQL includes three unique indexes, additional owner/expiry indexes, normalized-email and positive-counter checks, and BEGIN/COMMIT. The schema cannot represent custom CHECK constraints; preserve those SQL additions in future migration reviews.

After **you review and approve the migration**, confirm the target database and existing migration history using `npx prisma migrate status`. Apply it through your normal reviewed migration workflow (`npx prisma migrate deploy` for an already-baselined database), then regenerate the client. These commands were not applied as part of this implementation. Do not reset or push the schema onto an existing database. If earlier tables were installed manually without Prisma migration history, reconcile/baseline that history separately before deploying this migration.

Set `BETTER_AUTH_SECRET` and `BETTER_AUTH_URL` yourself in the ignored local environment or deployment secret store. `.env.example` contains placeholders only. A secret can be generated locally using a cryptographic generator, for example `openssl rand -base64 48`; do not paste it into tracked files or logs. Do not change the existing DATABASE_URL merely to enable auth. Restart the server after configuration changes. Builds and catalog browsing do not require auth secrets.

## Email verification and future recovery

User.emailVerified starts false. Email OTP verification is now implemented using the existing Verification model; [the email verification guide](email-verification.md) describes secure storage, limits, SMTP, and the local mailbox. Password login remains available before verification to preserve existing behavior. Future email-sensitive privileged actions must explicitly check the verified flag on the server.

Password recovery remains a later phase. Password-reset session revocation is configured in advance, but recovery and email-change endpoints remain disabled. Verification codes are never returned through public endpoints. No cloud service or real SMTP credentials were created.

Favorites remain in browser memory. Phase 5 adds a separate cart provider: guest bags store only variant references, quantities and transfer metadata locally; account bags are server-owned PostgreSQL records once the reviewed migration is applied. No identity/session tokens or authenticated cart snapshots are stored locally. Guest transfers are idempotent, session changes hide the previous account's snapshot, and logout never copies an authenticated bag into guest storage. See [persistent cart](persistent-cart.md). Checkout and payments remain unavailable.

## Tests and limits of verification

```sh
npm run test:auth
npm run test:auth:production
npm run test:catalog
npm run db:validate
npm run lint
npm run typecheck
npm run build
```

Auth tests exercise the real Better Auth handler and real Argon2id implementation with the library's isolated memory adapter. They cover normalized identity, password hashing, duplicate signup privacy, invalid-login consistency, CSRF, production cookie flags, login/logout/revocation, expiry/tampering, server account authorization, narrow data exposure, rate limits, and fail-closed outages. Production policy is explicitly configured in the tests, and `test:auth:production` reruns the entire suite in a child process with real `NODE_ENV=production`. It does not alter secret files.

Automated auth/OTP suites use isolated memory-adapter data and email captures, not existing PostgreSQL customer records or real recipients. Live SMTP and full PostgreSQL OTP integration require the owner's configured development setup; these are not claimed from unit tests. Read-only checks confirm the catalog and existing auth metadata remain intact. The feature does not install or reset database tables.

## File manifest

| Files | Change |
| --- | --- |
| `package.json`, `package-lock.json` | Pinned Better Auth/Argon2 dependencies and auth test commands |
| `.env.example` | Placeholder-only auth origin, secret, and optional trusted-proxy header |
| `prisma/schema.prisma` | Five additive auth models; catalog models unchanged |
| `prisma/migrations/20261117010000_customer_auth/migration.sql` | Generated, unapplied additive SQL with custom checks |
| `src/lib/auth/policy.ts`, `factory.ts` | Configuration validation, normalization, password/cookie/session policy |
| `src/lib/auth/server.ts`, `session.ts`, `access.ts` | Server-only Prisma auth, atomic throttles, customer DAL and protected responses |
| `src/lib/auth/http.ts` | Allowlisted HTTP boundary, CSRF/body validation, generic responses |
| `src/lib/auth/form.ts`, `form.test.ts` | Shared post-submit homepage navigation and focused redirect/error tests |
| `src/lib/auth/auth.test.ts`, `scripts/test-auth-production.mjs` | Isolated security/access-control tests and actual production-mode runner |
| `src/app/api/auth/[...all]/route.ts`, `src/app/api/account/route.ts` | Auth endpoints and independently protected account API |
| `src/app/login/page.tsx`, `src/app/register/page.tsx`, `src/app/account/page.tsx` | Customer pages and protected request-time account content |
| `src/components/auth-form.tsx`, `logout-button.tsx` | Accessible auth forms and logout control |
| `src/components/browsing-session.tsx`, `src/app/layout.tsx`, `src/components/cart-provider.tsx` | Keep favorites in memory and persist isolated guest/account bags across navigation |
| `src/components/header.tsx`, `brand.tsx`, `storefront.tsx` | Account/home navigation and accurate privacy/account copy |
| `src/app/globals.css` | Responsive auth styling matching the storefront |
| `README.md`, `docs/authentication.md` | Activation instructions, security decisions, test limits and file manifest |

References: [Better Auth Prisma adapter](https://better-auth.com/docs/adapters/prisma), [security](https://better-auth.com/docs/reference/security), [email/password](https://better-auth.com/docs/authentication/email-password), [rate limiting](https://better-auth.com/docs/concepts/rate-limit).
