import { describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { ADMIN, FakeChain, testConfig, testDb } from "./helpers";

function setup(over: Record<string, string> = {}) {
  const db = testDb();
  const cfg = testConfig(over);
  const chain = new FakeChain();
  const app = createApp({ db, cfg, reader: chain, fetch: async () => new Response("ok") });
  return { db, cfg, chain, app };
}

const auth = { authorization: `Bearer ${ADMIN}`, "content-type": "application/json" };

describe("http api", () => {
  it("requires the admin token to create invoices unless public create is on", async () => {
    const { app } = setup();
    const res = await app.request("/api/invoices", { method: "POST", body: JSON.stringify({ amount: "5", description: "x" }), headers: { "content-type": "application/json" } });
    expect(res.status).toBe(401);
    expect((await app.request("/")).status).toBe(200);
    expect(await (await app.request("/")).text()).toContain("Admin token");

    const pub = setup({ PUBLIC_CREATE: "true" }).app;
    const ok = await pub.request("/api/invoices", { method: "POST", body: JSON.stringify({ amount: "5", description: "x" }), headers: { "content-type": "application/json" } });
    expect(ok.status).toBe(201);
  });

  it("creates an invoice, serves its payment page and reports it paid", async () => {
    const { app, chain } = setup();
    const res = await app.request("/api/invoices", { method: "POST", headers: auth, body: JSON.stringify({ amount: "42", description: "Website <audit>", reference: "inv-7" }) });
    expect(res.status).toBe(201);
    const inv = (await res.json()) as { id: string; amount_due: string; amount_due_units: string; pay_url: string; status: string };
    expect(inv.status).toBe("pending");
    expect(inv.pay_url).toBe(`/i/${inv.id}`);

    const page = await (await app.request(`/i/${inv.id}`)).text();
    expect(page).toContain(`${inv.amount_due} USDC`);
    expect(page).toContain("Website &lt;audit&gt;");
    expect(page).toContain("<svg");
    expect(page).toContain(`ethereum:0x036CbD53842c5426634e7929541eC2318f3dCF7e@84532/transfer?address=0xA08b0829305Aeb58aae50FACF6e7c4054Db12F85&amp;uint256=${inv.amount_due_units}`);

    chain.pay(inv.amount_due_units, 95n);
    const refreshed = (await (await app.request(`/api/invoices/${inv.id}/refresh`, { method: "POST" })).json()) as { status: string; explorer_url: string };
    expect(refreshed.status).toBe("paid");
    expect(refreshed.explorer_url).toMatch(/^https:\/\/sepolia\.basescan\.org\/tx\/0x/);
    expect(await (await app.request(`/i/${inv.id}`)).text()).toContain("Paid by");
  });

  it("returns validation errors as 400", async () => {
    const { app } = setup();
    const res = await app.request("/api/invoices", { method: "POST", headers: auth, body: JSON.stringify({ amount: "1.999", description: "x" }) });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toMatch(/decimals/);
  });

  it("supports form login and the dashboard flow", async () => {
    const { app } = setup();
    const bad = await app.request("/login", { method: "POST", body: new URLSearchParams({ token: "wrong" }) });
    expect(bad.status).toBe(401);
    const login = await app.request("/login", { method: "POST", body: new URLSearchParams({ token: ADMIN }) });
    expect(login.status).toBe(303);
    const cookie = login.headers.get("set-cookie")!.split(";")[0];
    const created = await app.request("/invoices", { method: "POST", headers: { cookie }, body: new URLSearchParams({ amount: "9.99", description: "Hosting" }) });
    expect(created.status).toBe(303);
    expect(created.headers.get("location")).toMatch(/^\/i\/[a-z0-9]{12}$/);
    const dash = await (await app.request("/", { headers: { cookie } })).text();
    expect(dash).toContain("Hosting");
    const list = await app.request("/api/invoices", { headers: auth });
    expect(((await list.json()) as { data: unknown[] }).data).toHaveLength(1);
  });

  it("404s unknown invoices and protects scan", async () => {
    const { app } = setup();
    expect((await app.request("/i/nope")).status).toBe(404);
    expect((await app.request("/api/invoices/nope")).status).toBe(404);
    expect((await app.request("/api/scan", { method: "POST" })).status).toBe(401);
    expect((await app.request("/api/scan", { method: "POST", headers: auth })).status).toBe(200);
  });
});

it("rejects malformed list limits before querying SQLite", async () => {
  const { app } = setup();
  for (const limit of ["-1", "1.5", "0", "nope", "Infinity"]) {
    expect((await app.request("/api/invoices?limit=" + limit, {headers: auth})).status).toBe(400);
  }
  expect((await app.request("/api/invoices?limit=999", {headers: auth})).status).toBe(200);
});

it("rejects non-object JSON invoice requests with a client error", async () => {
  const { app } = setup();
  for (const body of ["null", "[]", "false"]) {
    const response = await app.request("/api/invoices", { method: "POST", headers: auth, body });
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({error: "Body must be a JSON object"});
  }
});
