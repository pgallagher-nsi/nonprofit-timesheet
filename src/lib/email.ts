// Microsoft Graph app-only email (client-credentials). Used by the leave and
// timesheet approval flows to notify supervisors and employees. Reuses the existing Entra app
// (AZURE_AD_CLIENT_ID/SECRET/TENANT_ID); the app needs the Mail.Send
// APPLICATION permission with admin consent, and a sender mailbox in
// GRAPH_MAIL_SENDER.
//
// Design: sending is best-effort and NEVER fails the caller. A missing
// GRAPH_MAIL_SENDER makes every send a no-op, so local dev works without any
// mail configuration. Any error is caught and logged, not thrown. Outside
// production, mail is only ever delivered to MAIL_REDIRECT_TO (see sendMail).

const TOKEN_ENDPOINT = (tenant: string) =>
  `https://login.microsoftonline.com/${tenant}/oauth2/v2.0/token`;

const MAIL_CONFIG_VARS = [
  "AZURE_AD_CLIENT_ID",
  "AZURE_AD_CLIENT_SECRET",
  "AZURE_AD_TENANT_ID",
  "GRAPH_MAIL_SENDER",
] as const;

/** Names (never values) of the mail settings that are missing. */
function missingMailConfig(): string[] {
  return MAIL_CONFIG_VARS.filter((v) => !process.env[v]);
}

/** True only when all four pieces of mail config are present. */
export function emailConfigured(): boolean {
  return missingMailConfig().length === 0;
}

async function getAppToken(): Promise<string> {
  const tenant = process.env.AZURE_AD_TENANT_ID as string;
  const body = new URLSearchParams({
    client_id: process.env.AZURE_AD_CLIENT_ID as string,
    client_secret: process.env.AZURE_AD_CLIENT_SECRET as string,
    scope: "https://graph.microsoft.com/.default",
    grant_type: "client_credentials",
  });
  const res = await fetch(TOKEN_ENDPOINT(tenant), {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });
  if (!res.ok) {
    throw new Error(`Graph token request failed (${res.status}): ${await res.text()}`);
  }
  const json = (await res.json()) as { access_token?: string };
  if (!json.access_token) throw new Error("Graph token response had no access_token.");
  return json.access_token;
}

/** Escape user-supplied text before placing it in an email's HTML body. */
export function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Absolute link into the app (NEXTAUTH_URL is the deployed base URL). */
export function appLink(path: string): string {
  return `${process.env.NEXTAUTH_URL ?? ""}${path}`;
}

export interface MailMessage {
  to: string;
  subject: string;
  /** Rendered as HTML body. */
  html: string;
}

/**
 * Send an email via Microsoft Graph. Best-effort: returns true on success,
 * false on failure or when mail is not configured. Never throws.
 */
export async function sendMail(msg: MailMessage): Promise<boolean> {
  // Local dev may point at the production user list, so outside production mail goes
  // ONLY to MAIL_REDIRECT_TO (a tester's own inbox), with the intended recipient
  // in the subject. With no redirect set, nothing is sent. Ignored in production.
  // Every outcome (skipped, sent, failed) is logged in every environment, so the
  // server log always shows whether an email went out.
  const isProd = process.env.NODE_ENV === "production";
  const redirect = isProd ? undefined : process.env.MAIL_REDIRECT_TO?.trim();
  const missing = missingMailConfig();
  if (missing.length || (!isProd && !redirect)) {
    const why = missing.length ? `not configured, missing ${missing.join(", ")}` : "no MAIL_REDIRECT_TO";
    const line = `[mail skipped, ${why}] to=${msg.to} subject="${msg.subject}"`;
    if (isProd) console.error(line);
    else console.info(line);
    return false;
  }
  const to = redirect || msg.to;
  const subject = redirect ? `[TEST for ${msg.to}] ${msg.subject}` : msg.subject;
  try {
    const token = await getAppToken();
    const sender = process.env.GRAPH_MAIL_SENDER as string;
    const res = await fetch(
      `https://graph.microsoft.com/v1.0/users/${encodeURIComponent(sender)}/sendMail`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          message: {
            subject,
            body: { contentType: "HTML", content: msg.html },
            toRecipients: [{ emailAddress: { address: to } }],
          },
          saveToSentItems: false,
        }),
      }
    );
    if (!res.ok) {
      throw new Error(`Graph sendMail failed (${res.status}): ${await res.text()}`);
    }
    console.info(
      redirect
        ? `[mail sent to ${to}, intended for ${msg.to}] subject="${msg.subject}"`
        : `[mail sent] to=${to} subject="${msg.subject}"`
    );
    return true;
  } catch (err) {
    // Mail must never break a leave submit/approval. Log and move on.
    console.error(`sendMail error: to=${msg.to} subject="${msg.subject}":`, (err as Error).message);
    return false;
  }
}
