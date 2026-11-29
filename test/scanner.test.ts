import { describe, expect, it } from "vitest";
import { notifyPaid, hmacSha256Hex } from "../src/notify";
import { scan, scanIfStale } from "../src/scanner";
import { createInvoice, getInvoice, getMeta, type Invoice } from "../src/store";
import { FakeChain, PAYER, testConfig, testDb } from "./helpers";

describe("scanner", () => {
  it("marks the invoice paid when the exact amount arrives", async () => {
    const db = testDb();
    const cfg = testConfig();
    const chain = new FakeChain();
    const inv = await createInvoice(db, cfg, { amount: "12.50", description: "x" });
    const t = chain.pay(inv.amount_due, 90n);
    const paid: Invoice[] = [];
    const r = await scan(db, cfg, chain, async (i) => void paid.push(i));
    expect(r.paid.map((i) => i.id)).toEqual([inv.id]);
    expect(paid).toHaveLength(1);
    const after = (await getInvoice(db, inv.id))!;
    expect(after.status).toBe("paid");
    expect(after.tx_hash).toBe(t.txHash);
    expect(after.payer).toBe(PAYER);
    expect(after.block_number).toBe(90);
  });

  it("ignores wrong amounts, early blocks and unconfirmed blocks", async () => {
    const db = testDb();
    const cfg = testConfig({ CONFIRMATIONS: "3" });
    const chain = new FakeChain();
    const inv = await createInvoice(db, cfg, { amount: "10", description: "x" });
    chain.pay(10_000_000n, 90n); // base amount without the unique offset
    chain.pay(BigInt(inv.amount_due) + 1n, 91n);
    chain.blockTimes.set(92n, inv.created_at - 10 * 60_000);
    chain.pay(inv.amount_due, 92n); // before the invoice existed
    chain.pay(inv.amount_due, 99n); // head is 100, needs 3 confirmations => safe is 98
    const r = await scan(db, cfg, chain);
    expect(r.paid).toHaveLength(0);
    expect(r.toBlock).toBe("98");
    expect((await getInvoice(db, inv.id))!.status).toBe("pending");
    chain.head = 101n;
    const r2 = await scan(db, cfg, chain);
    expect(r2.paid.map((i) => i.id)).toEqual([inv.id]);
  });

  it("resumes from the last scanned block in chunks and never pays twice", async () => {
    const db = testDb();
    const cfg = testConfig({ SCAN_CHUNK_BLOCKS: "10", START_BLOCK_LOOKBACK: "50" });
    const chain = new FakeChain();
    const a = await createInvoice(db, cfg, { amount: "1", description: "a" });
    const b = await createInvoice(db, cfg, { amount: "1", description: "b" });
    chain.pay(a.amount_due, 60n);
    await scan(db, cfg, chain);
    expect(chain.calls[0]).toEqual([50n, 59n]);
    expect(await getMeta(db, "last_scanned_block")).toBe("100");
    // A replayed log (e.g. re-org or re-scan) and a second transfer in the same tx.
    chain.head = 110n;
    chain.pay(b.amount_due, 105n, { txHash: chain.transfers[0].txHash, logIndex: 0 });
    const r = await scan(db, cfg, chain);
    expect(r.paid).toHaveLength(0);
    expect((await getInvoice(db, b.id))!.status).toBe("pending");
  });

  it("shrinks the block range when the RPC rejects it", async () => {
    const db = testDb();
    const cfg = testConfig({ SCAN_CHUNK_BLOCKS: "100", START_BLOCK_LOOKBACK: "100" });
    const chain = new FakeChain();
    const inv = await createInvoice(db, cfg, { amount: "2", description: "x" });
    chain.pay(inv.amount_due, 70n);
    const orig = chain.getTransfers.bind(chain);
    chain.getTransfers = async (from, to) => {
      if (to - from + 1n > 30n) throw new Error("HTTP request failed. Status: 413. eth_getLogs is limited to a 30 range");
      return orig(from, to);
    };
    const r = await scan(db, cfg, chain);
    expect(r.paid.map((i) => i.id)).toEqual([inv.id]);
    expect(r.toBlock).toBe("100");
  });

  it("does not match expired invoices", async () => {
    const db = testDb();
    const cfg = testConfig({ INVOICE_TTL_HOURS: "1" });
    const chain = new FakeChain();
    const inv = await createInvoice(db, cfg, { amount: "3", description: "x" }, Date.now() - 2 * 3600_000);
    const r1 = await scan(db, cfg, chain);
    expect(r1.expired).toBe(1);
    chain.head = 120n;
    chain.pay(inv.amount_due, 110n);
    const r2 = await scan(db, cfg, chain);
    expect(r2.paid).toHaveLength(0);
  });

  it("throttles page-triggered scans", async () => {
    const db = testDb();
    const cfg = testConfig();
    const chain = new FakeChain();
    const now = Date.now();
    expect(await scanIfStale(db, cfg, chain, async () => {}, 10_000, now)).not.toBeNull();
    expect(await scanIfStale(db, cfg, chain, async () => {}, 10_000, now + 5_000)).toBeNull();
    expect(await scanIfStale(db, cfg, chain, async () => {}, 10_000, now + 11_000)).not.toBeNull();
  });
});

describe("notifications", () => {
  it("posts a signed webhook and emails merchant and customer", async () => {
    const db = testDb();
    const cfg = testConfig({
      WEBHOOK_URL: "https://hooks.example/paid",
      WEBHOOK_SECRET: "whsec",
      RESEND_API_KEY: "re_test",
      EMAIL_FROM: "billing@example.com",
      NOTIFY_EMAIL: "me@example.com",
    });
    const inv = await createInvoice(db, cfg, { amount: "7", description: "x", customerEmail: "client@example.com" });
    const calls: { url: string; init: RequestInit }[] = [];
    const errors = await notifyPaid(cfg, { ...inv, status: "paid", tx_hash: "0xabc", payer: PAYER }, async (url, init) => {
      calls.push({ url, init: init! });
      return new Response("ok");
    });
    expect(errors).toEqual([]);
    const hook = calls.find((c) => c.url === "https://hooks.example/paid")!;
    const body = String(hook.init.body);
    expect(JSON.parse(body)).toMatchObject({ type: "invoice.paid", data: { id: inv.id, status: "paid", tx_hash: "0xabc" } });
    expect((hook.init.headers as Record<string, string>)["x-usdc-invoice-signature"]).toBe(`sha256=${await hmacSha256Hex("whsec", body)}`);
    const emails = calls.filter((c) => c.url === "https://api.resend.com/emails").map((c) => JSON.parse(String(c.init.body)).to[0]);
    expect(emails).toEqual(["me@example.com", "client@example.com"]);
  });

  it("reports failures without throwing", async () => {
    const cfg = testConfig({ WEBHOOK_URL: "https://hooks.example/paid" });
    const db = testDb();
    const inv = await createInvoice(db, cfg, { amount: "7", description: "x" });
    const errors = await notifyPaid(cfg, inv, async () => new Response("no", { status: 500 }));
    expect(errors[0]).toMatch(/500/);
  });
});
