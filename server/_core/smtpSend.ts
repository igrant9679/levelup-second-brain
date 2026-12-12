/** Send one message through a member's own SMTP account (moved out of oauth-sync.ts in build -326, so drafts use it too). */
import nodemailer from "nodemailer";
import * as db from "../db";
import { mailTlsOptions } from "./mailTrust";
import { publicConnectTarget } from "./netGuard";

export async function smtpAccountOf(userId: number, accountId?: number) {
  return accountId ? db.getSmtpImapAccountById(userId, accountId) : db.getSmtpImapAccount(userId);
}

export async function sendViaSmtp(account: NonNullable<Awaited<ReturnType<typeof smtpAccountOf>>>, m: { to: string; cc?: string; bcc?: string; subject: string; html: string }): Promise<void> {
  // Port-aware TLS mode — see testSmtpConnection: 465 = implicit TLS,
  // 587 = STARTTLS, regardless of the stored encryption label.
  const port = Number(account.smtpPort) || 587;
  const secure = port === 465 ? true : port === 587 ? false : account.smtpEncryption === "ssl";
  const target: { connectHost: string; servername?: string } = await publicConnectTarget(account.smtpHost); // audit F21
  const transporter = nodemailer.createTransport({
    host: target.connectHost,
    port,
    secure,
    requireTLS: !secure && account.smtpEncryption !== "none",
    auth: { user: account.smtpUsername, pass: account.smtpPassword },
    tls: { ...mailTlsOptions(), ...(target.servername ? { servername: target.servername } : {}) },
    connectionTimeout: 15000,
    greetingTimeout: 15000,
    socketTimeout: 20000,
  });
  try {
    await transporter.sendMail({
      from: account.displayName ? `"${account.displayName}" <${account.email}>` : account.email,
      to: m.to, cc: m.cc || undefined, bcc: m.bcc || undefined, subject: m.subject, html: m.html,
    });
  } finally {
    transporter.close();
  }
}
