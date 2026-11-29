import { describe, expect, it } from "vitest";
import { formatUsdc, parseUsdc } from "../src/amount";
import { loadConfig } from "../src/config";
import { createInvoice, expireInvoices, getInvoice } from "../src/store";
import { MERCHANT, testConfig, testDb } from "./helpers";

describe("amounts", () => {
  it("parses whole and cent amounts", () => {
    expect(parseUsdc("25")).toBe(25_000_000n);
    expect(parseUsdc("0.5")).toBe(500_000n);
    expect(formatUsdc(25_000_137n)).toBe("25.000137");
  });
  it("rejects bad amounts", () => {
    for (const bad of ["", "0", "-1", "1.001", "abc", "1e3", "2000000"]) expect(() => parseUsdc(bad)).toThrow();
  });
});

describe("config", () => {
  it("requires a merchant address and admin token", () => {
    expect(() => loadConfig({ ADMIN_TOKEN: "x".repeat(16) })).toThrow(/MERCHANT_ADDRESS/);
    expect(() => loadConfig({ MERCHANT_ADDRESS: MERCHANT, ADMIN_TOKEN: "short" })).toThrow(/ADMIN_TOKEN/);
    expect(() => loadConfig({ CHAIN: "eth", MERCHANT_ADDRESS: MERCHANT, ADMIN_TOKEN: "x".repeat(16) })).toThrow(/CHAIN/);
  });
  it("defaults to Base Sepolia USDC", () => {
    const cfg = testConfig();
    expect(cfg.chain.id).toBe(84532);
    expect(cfg.usdcAddress).toBe("0x036CbD53842c5426634e7929541eC2318f3dCF7e");
  });
});

describe("invoices", () => {
  it("gives every pending invoice for the same amount a unique amount due", async () => {
    const db = testDb();
    const cfg = testConfig();
    const a = await createInvoice(db, cfg, { amount: "25", description: "a" });
    const b = await createInvoice(db, cfg, { amount: "25", description: "b" });
    const c = await createInvoice(db, cfg, { amount: "25", description: "c" });
    expect(new Set([a.amount_due, b.amount_due, c.amount_due]).size).toBe(3);
    for (const i of [a, b, c]) {
      const extra = BigInt(i.amount_due) - 25_000_000n;
      expect(extra > 0n && extra < 10_000n).toBe(true);
    }
  });

  it("validates input", async () => {
    const db = testDb();
    const cfg = testConfig();
    await expect(createInvoice(db, cfg, { amount: "10", description: "" })).rejects.toThrow(/Description/);
    await expect(createInvoice(db, cfg, { amount: "1.234", description: "x" })).rejects.toThrow(/decimals/);
    await expect(createInvoice(db, cfg, { amount: "10", description: "x", customerEmail: "nope" })).rejects.toThrow(/email/);
  });

  it("expires old invoices and frees their amount", async () => {
    const db = testDb();
    const cfg = testConfig({ INVOICE_TTL_HOURS: "1" });
    const t0 = 1_700_000_000_000;
    const a = await createInvoice(db, cfg, { amount: "5", description: "a" }, t0);
    expect(await expireInvoices(db, t0 + 3600_000)).toBe(1);
    expect((await getInvoice(db, a.id))!.status).toBe("expired");
    const b = await createInvoice(db, cfg, { amount: "5", description: "b" }, t0 + 3600_001);
    expect(b.amount_due).toBe(a.amount_due);
  });
});
