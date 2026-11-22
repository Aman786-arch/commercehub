import { mkdir, writeFile } from "node:fs/promises";
import { resolve, join } from "node:path";
import { randomUUID } from "node:crypto";
import nodemailer from "nodemailer";
import type SMTPTransport from "nodemailer/lib/smtp-transport";

export interface VerificationEmail { to: string; code: string; purpose?: "verification" | "sign-in"; }
export type DeliverVerificationEmail = (message: VerificationEmail) => Promise<void>;
type Mail = { from: string; to: string; subject: string; text: string };
type SmtpFactory = (options: SMTPTransport.Options) => { sendMail: (mail: Mail) => Promise<unknown> };

/** Local mailbox is never served by Next.js. Production never falls back to it. */
export function createVerificationEmailTransport(
  env: NodeJS.ProcessEnv,
  mailbox = resolve(process.cwd(), ".local", "mail"),
  makeSmtp: SmtpFactory = nodemailer.createTransport,
): DeliverVerificationEmail {
  const production = env.NODE_ENV === "production";
  const transport = env.EMAIL_TRANSPORT ?? (production ? "smtp" : "file");
  if (transport === "file") {
    if (production) throw new Error("File email transport is forbidden in production.");
    return async ({ to, code, purpose }) => {
      await mkdir(mailbox, { recursive: true, mode: 0o700 });
      const email = { to, subject: purpose === "sign-in" ? "Your CommerceHub sign-in code" : "Verify your CommerceHub email", text: `Your ${purpose === "sign-in" ? "sign-in" : "verification"} code is ${code}. It expires in 5 minutes. If you did not request this, ignore this message.` };
      await writeFile(join(mailbox, `${Date.now()}-${randomUUID()}.json`), JSON.stringify(email, null, 2), { flag: "wx", mode: 0o600 });
    };
  }
  if (transport !== "smtp") throw new Error("Unsupported email transport.");
  const host = env.SMTP_HOST?.toLowerCase();
  const from = env.EMAIL_FROM;
  let user = env.SMTP_USER;
  let pass = env.SMTP_PASSWORD;
  const portSetting = env.SMTP_PORT ?? "587";
  const port = Number(portSetting);
  const address = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;
  if (!host || /[\s<>/\\:@\x00-\x1f\x7f]/.test(host) || !from || !address.test(from) || /[\x00-\x1f\x7f]/.test(from) ||
      !user || !pass?.trim() || /[<>\x00-\x1f\x7f]/.test(user) || /[<>\x00-\x1f\x7f]/.test(pass) || !["465", "587"].includes(portSetting)) {
    throw new Error("Configure SMTP_HOST, SMTP_PORT (465 or 587), SMTP_USER, SMTP_PASSWORD and a bare EMAIL_FROM address.");
  }
  if (host === "smtp.gmail.com") {
    user = user.trim().toLowerCase();
    // Google displays app passwords in groups. Strip display spaces only for
    // Gmail, never alter passwords for another SMTP service.
    pass = pass.replace(/ /g, "");
    if (!address.test(user) || !/^[a-z0-9]{16}$/i.test(pass) || from.toLowerCase() !== user) {
      throw new Error("Gmail SMTP requires a full email address, a 16-character Google app password and EMAIL_FROM matching SMTP_USER.");
    }
  }
  const sender = makeSmtp({ host, port, secure: port === 465, requireTLS: true,
    auth: { user, pass }, tls: { rejectUnauthorized: true },
    connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 15_000,
    logger: false, debug: false,
  });
  return async ({ to, code, purpose }) => {
    try {
      const result = await sender.sendMail({ from, to, subject: purpose === "sign-in" ? "Your CommerceHub sign-in code" : "Verify your CommerceHub email",
        text: `Your ${purpose === "sign-in" ? "sign-in" : "verification"} code is ${code}. It expires in 5 minutes. If you did not request this, ignore this message.`,
      });
      if (result && typeof result === "object" && "rejected" in result && Array.isArray(result.rejected) && result.rejected.length) throw new Error("Recipient rejected");
    } catch {
      // Provider errors may contain credentials, message content or addresses.
      // Do not attach a cause or return SMTP responses to callers.
      throw new Error("Email delivery is temporarily unavailable.");
    }
  };
}
