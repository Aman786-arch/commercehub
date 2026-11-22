# Gmail SMTP for local OTP delivery

CommerceHub already uses Nodemailer SMTP for verification and passwordless sign-in codes. This setup selects that same transport in local development. No new provider integration, database migration, OAuth client, dependency or OTP endpoint is needed. File transport remains the default development/testing option.

## Private setup

1. In the sending Google account, enable **2-Step Verification**, then open [App passwords](https://myaccount.google.com/apppasswords). Create an app password named CommerceHub local development. Use the generated app password, never the ordinary Google sign-in password. See [Google's app-password instructions](https://support.google.com/accounts/answer/185833). If the option is unavailable, Google account security settings or a Workspace administrator may restrict it; use an eligible account or keep file transport. Do not weaken account security to bypass restrictions.
2. Edit the existing **project-root `.env.local` privately in your editor**. Preserve `DATABASE_URL`, `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL` and all unrelated settings. Add/update only the following entries. Replace the angle-bracket placeholders yourself; do not paste values into chat, source files, screenshots or shell commands:

```dotenv
EMAIL_TRANSPORT="smtp"
SMTP_HOST="smtp.gmail.com"
SMTP_PORT="587"
SMTP_USER="<FULL_SENDING_GOOGLE_ACCOUNT_EMAIL>"
EMAIL_FROM="<SAME_EMAIL_AS_SMTP_USER>"
SMTP_PASSWORD="<16_CHARACTER_GOOGLE_APP_PASSWORD>"
```

`SMTP_USER` is the full sending Gmail or eligible Workspace address, not the recipient and not just the mailbox name. This setup requires `EMAIL_FROM` to match it (case-insensitively); custom Gmail send-as aliases are intentionally not configured. The app password is 16 characters; display grouping spaces are accepted and removed only for `smtp.gmail.com`. All credential variables are server-only; never use `NEXT_PUBLIC_` prefixes. `.env.local` is already Git-ignored. Keep it private, outside shared logs/backups, and do not copy it into `.env.example`. No real environment file is read, changed or populated by this implementation.

Google documents [port 587 with STARTTLS or port 465 with implicit TLS](https://developers.google.com/workspace/gmail/imap/imap-smtp). The application chooses TLS mode from the port automatically. Do not add a separate `SMTP_SECURE` variable or disable certificate validation. To use 465, change only `SMTP_PORT="465"`. Plaintext/port 25 and opportunistic unencrypted fallback are not supported.

3. Clear any old non-secret terminal overrides from earlier file-transport testing, then restart Next.js so it reloads `.env.local`:

```powershell
Remove-Item Env:EMAIL_TRANSPORT -ErrorAction SilentlyContinue
npm.cmd run dev
```

Do not put credentials into PowerShell environment assignments: those can enter shell history. Existing process environment variables override `.env.local`; if your shell already defines `SMTP_*` or `EMAIL_FROM`, remove those overrides privately without printing their values, or start a clean terminal. Do not run `Get-Content .env.local`, dump `process.env`, enable SMTP debug logging, or share raw SMTP exceptions.

## Test delivery without replacing the OTP system

1. Use an existing unverified test customer that you control, sign in with its password and open `/verify-email`. Request a new verification code after the existing 60-second cooldown. This manual action sends real mail and will update the usual OTP/throttle records; no automated check in this task modifies existing customers. Registration continues sending verification mail for newly created customers too.
2. Check the recipient's Gmail inbox and Spam folder for **Verify your CommerceHub email**. Enter the latest six-digit code within five minutes. Verification keeps the session intact and returns to `/`. Nothing writes a new `.local/mail` message in SMTP mode; old captured messages are not deleted.
3. For an already verified test customer, log out, choose **Sign in with email code** on `/login`, and request a code. Check for **Your CommerceHub sign-in code**, then redeem it within five minutes. Unknown/unverified addresses still get the same generic request response and receive no sign-in email. Password login remains available.

SMTP acceptance does not guarantee inbox placement. Gmail filtering, account restrictions, quota limits and network access can affect delivery. Request responses intentionally do not reveal account existence or detailed provider failures. Do not repeatedly click resend; all existing server-side cooldowns, five-attempt limits and send budgets remain enforced.

## Failure handling and troubleshooting

- Missing/placeholder settings, invalid ports, unsafe host/header values, malformed Gmail app passwords or mismatched sender/user are rejected before a send. Format validation cannot prove that an app password is valid; only Gmail can authenticate it.
- SMTP authentication, TLS, connection timeouts and rejected-recipient failures become a fixed generic delivery error. No original provider exception/cause, credential, OTP or session token is returned or logged. Nodemailer `logger` and `debug` remain disabled, certificate verification stays enabled and connections are bounded by timeouts.
- Authenticated verification resend returns a generic `503` if delivery fails. Registration and public sign-in-code requests retain generic success responses even on delivery failure, to prevent account enumeration. They do not claim that Gmail accepted a message. A failed send still consumes the rate budget; retry only after the cooldown. Password login/logout do not depend on SMTP availability.
- If no message arrives, privately recheck sender/user equality, correct app password, 2-Step Verification, selected SMTP mode and terminal overrides, then restart Next.js. Try the other supported TLS port if your network blocks one. Check Spam and Google account security notices; do not disable TLS or enable debug logs. Google may revoke app passwords after account security/password changes; create a replacement privately and revoke the old one as appropriate. Never share a raw authentication error or credential for troubleshooting.

## Return to private file testing

Set `EMAIL_TRANSPORT="file"` in `.env.local` and restart `npm.cmd run dev`. You can leave the private SMTP entries in that file; file mode does not use them or contact Gmail. Development-only captures remain in `.local/mail`, outside `public/`. Do not publish those files; they contain email codes. Production continues rejecting file mode. Never silently fall back to files when SMTP is selected.

## Validation performed

Transport tests inject a fake SMTP client and use dummy addresses/passwords. They cover Gmail's two TLS ports, grouped app passwords, validation failures, generic-provider password preservation, both OTP subjects, sanitized rejection/errors and absence of file fallback. Existing Better Auth tests continue exercising verification, passwordless login and failure handling with isolated memory data. They never connect to Gmail or read `.env.local`; live inbox delivery requires the private setup and deliberate manual requests above.
