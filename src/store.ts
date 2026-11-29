import type { Config } from "./config";
import { isUniqueViolation, type Db } from "./db";
import { MAX_OFFSET, parseUsdc } from "./amount";

export type InvoiceStatus = "pending" | "paid" | "expired";

export interface Invoice {
  id: string;
  created_at: number;
  expires_at: number;
  status: InvoiceStatus;
  description: string;
  customer_email: string | null;
  reference: string | null;
  amount: string;
  amount_due: string;
  chain_id: number;
  token: string;
  pay_to: string;
  paid_at: number | null;
  tx_hash: string | null;
  log_index: number | null;
  payer: string | null;
  block_number: number | null;
}

export interface NewInvoice {
  amount: string;
  description: string;
  customerEmail?: string;
  reference?: string;
}

const ID_ALPHABET = "23456789abcdefghjkmnpqrstuvwxyz";

export function newId(len = 12): string {
  const bytes = crypto.getRandomValues(new Uint8Array(len));
  let out = "";
  for (const b of bytes) out += ID_ALPHABET[b % ID_ALPHABET.length];
  return out;
}

export class ValidationError extends Error {}

export function validateNewInvoice(input: Partial<NewInvoice>): NewInvoice & { units: bigint } {
  const description = String(input.description ?? "").trim();
  if (!description) throw new ValidationError("Description is required");
  if (description.length > 500) throw new ValidationError("Description is too long (max 500 characters)");
  let units: bigint;
  try {
    units = parseUsdc(String(input.amount ?? ""));
  } catch (e) {
    throw new ValidationError((e as Error).message);
  }
  const customerEmail = String(input.customerEmail ?? "").trim() || undefined;
  if (customerEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customerEmail)) throw new ValidationError("Customer email is invalid");
  const reference = String(input.reference ?? "").trim().slice(0, 200) || undefined;
  return { amount: String(input.amount), description, customerEmail, reference, units };
}

export async function expireInvoices(db: Db, now = Date.now()): Promise<number> {
  const r = await db.run("UPDATE invoices SET status = 'expired' WHERE status = 'pending' AND expires_at <= ?", [now]);
  return r.changes;
}

export async function createInvoice(db: Db, cfg: Config, input: Partial<NewInvoice>, now = Date.now()): Promise<Invoice> {
  const v = validateNewInvoice(input);
  await expireInvoices(db, now);
  const token = cfg.usdcAddress;
  for (let attempt = 0; attempt < 5; attempt++) {
    const taken = await db.all<{ amount_due: string }>(
      "SELECT amount_due FROM invoices WHERE status = 'pending' AND chain_id = ? AND token = ? AND pay_to = ? AND amount = ?",
      [cfg.chain.id, token, cfg.merchantAddress, v.units.toString()],
    );
    const used = new Set(taken.map((r) => BigInt(r.amount_due) - v.units));
    let offset = -1n;
    for (let k = 1n; k <= MAX_OFFSET; k++) {
      if (!used.has(k)) {
        offset = k;
        break;
      }
    }
    if (offset < 0n) throw new ValidationError("Too many open invoices for this amount; try again later");
    const inv: Invoice = {
      id: newId(),
      created_at: now,
      expires_at: now + cfg.invoiceTtlMs,
      status: "pending",
      description: v.description,
      customer_email: v.customerEmail ?? null,
      reference: v.reference ?? null,
      amount: v.units.toString(),
      amount_due: (v.units + offset).toString(),
      chain_id: cfg.chain.id,
      token,
      pay_to: cfg.merchantAddress,
      paid_at: null,
      tx_hash: null,
      log_index: null,
      payer: null,
      block_number: null,
    };
    try {
      await db.run(
        `INSERT INTO invoices (id, created_at, expires_at, status, description, customer_email, reference, amount, amount_due, chain_id, token, pay_to)
         VALUES (?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?, ?)`,
        [inv.id, inv.created_at, inv.expires_at, inv.description, inv.customer_email, inv.reference, inv.amount, inv.amount_due, inv.chain_id, inv.token, inv.pay_to],
      );
      return inv;
    } catch (e) {
      if (!isUniqueViolation(e)) throw e;
    }
  }
  throw new Error("Could not allocate a unique invoice amount");
}

export async function getInvoice(db: Db, id: string): Promise<Invoice | null> {
  return db.first<Invoice>("SELECT * FROM invoices WHERE id = ?", [id]);
}

export async function listInvoices(db: Db, limit = 50): Promise<Invoice[]> {
  return db.all<Invoice>("SELECT * FROM invoices ORDER BY created_at DESC LIMIT ?", [limit]);
}

export async function getMeta(db: Db, key: string): Promise<string | null> {
  return (await db.first<{ value: string }>("SELECT value FROM meta WHERE key = ?", [key]))?.value ?? null;
}

export async function setMeta(db: Db, key: string, value: string): Promise<void> {
  await db.run("INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", [key, value]);
}
