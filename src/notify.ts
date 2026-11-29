import type { Config } from "./config";
import { formatUsdc } from "./amount";
import type { Invoice } from "./store";

export function publicInvoice(inv: Invoice, cfg: Config) {
  return {
    id: inv.id,
    status: inv.status,
    description: inv.description,
    reference: inv.reference,
    amount: formatUsdc(inv.amount),
    amount_due: formatUsdc(inv.amount_due),
    amount_due_units: inv.amount_due,
    currency: "USDC",
    chain: cfg.chain.key,
    chain_id: inv.chain_id,
    token: inv.token,
    pay_to: inv.pay_to,
    created_at: new Date(inv.created_at).toISOString(),
    expires_at: new Date(inv.expires_at).toISOString(),
    paid_at: inv.paid_at ? new Date(inv.paid_at).toISOString() : null,
    tx_hash: inv.tx_hash,
    payer: inv.payer,
    block_number: inv.block_number,
    explorer_url: inv.tx_hash ? `${cfg.chain.explorer}/tx/${inv.tx_hash}` : null,
    pay_url: cfg.baseUrl ? `${cfg.baseUrl}/i/${inv.id}` : `/i/${inv.id}`,
  };
}

export async function hmacSha256Hex(secret: string, body: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export type FetchFn = (input: string, init?: RequestInit) => Promise<Response>;

async function sendEmail(cfg: Config, fetchFn: FetchFn, to: string, subject: string, text: string) {
  const res = await fetchFn("https://api.resend.com/emails", {
    method: "POST",
    headers: { authorization: `Bearer ${cfg.resendApiKey}`, "content-type": "application/json" },
    body: JSON.stringify({ from: cfg.emailFrom, to: [to], subject, text }),
  });
  if (!res.ok) throw new Error(`email to ${to} failed: ${res.status} ${await res.text()}`);
}

/** Sends the paid webhook and emails. Failures are logged and never undo the paid state. */
export async function notifyPaid(cfg: Config, inv: Invoice, fetchFn: FetchFn = fetch): Promise<string[]> {
  const errors: string[] = [];
  const data = publicInvoice(inv, cfg);
  if (cfg.webhookUrl) {
    try {
      const body = JSON.stringify({ type: "invoice.paid", created_at: new Date().toISOString(), data });
      const headers: Record<string, string> = { "content-type": "application/json", "user-agent": "usdc-invoice" };
      if (cfg.webhookSecret) headers["x-usdc-invoice-signature"] = `sha256=${await hmacSha256Hex(cfg.webhookSecret, body)}`;
      const res = await fetchFn(cfg.webhookUrl, { method: "POST", headers, body });
      if (!res.ok) throw new Error(`webhook failed: ${res.status}`);
    } catch (e) {
      errors.push(String((e as Error).message ?? e));
    }
  }
  if (cfg.resendApiKey && cfg.emailFrom) {
    const lines = [
      `Invoice ${inv.id} was paid: ${data.amount_due} USDC on ${cfg.chain.name}.`,
      `Description: ${inv.description}`,
      inv.reference ? `Reference: ${inv.reference}` : "",
      `Payer: ${inv.payer}`,
      `Transaction: ${data.explorer_url}`,
      data.pay_url.startsWith("http") ? `Invoice: ${data.pay_url}` : "",
    ].filter(Boolean);
    const targets: [string, string][] = [];
    if (cfg.notifyEmail) targets.push([cfg.notifyEmail, `Paid: ${data.amount_due} USDC — ${inv.description}`]);
    if (inv.customer_email) targets.push([inv.customer_email, `Receipt from ${cfg.businessName}: ${data.amount_due} USDC`]);
    for (const [to, subject] of targets) {
      try {
        await sendEmail(cfg, fetchFn, to, subject, lines.join("\n"));
      } catch (e) {
        errors.push(String((e as Error).message ?? e));
      }
    }
  }
  for (const e of errors) console.error(`[notify] invoice ${inv.id}: ${e}`);
  return errors;
}
