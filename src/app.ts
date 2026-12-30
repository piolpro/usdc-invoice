import { Hono, type Context } from "hono";
import { getCookie, setCookie, deleteCookie } from "hono/cookie";
import type { Config } from "./config";
import type { Db } from "./db";
import { notifyPaid, publicInvoice, type FetchFn } from "./notify";
import { scan, scanIfStale, type ChainReader } from "./scanner";
import { createInvoice, getInvoice, listInvoices, ValidationError, type Invoice } from "./store";
import { dashboardPage, loginPage, notFoundPage, paymentPage, qrSvg, eip681 } from "./views";

export interface Deps {
  db: Db;
  cfg: Config;
  reader: ChainReader;
  fetch?: FetchFn;
  /** Lets the Worker keep notification work alive after the response. */
  waitUntil?: (p: Promise<unknown>) => void;
}

const COOKIE = "ui_admin";

function safeEqual(a: string, b: string): boolean {
  const ea = new TextEncoder().encode(a);
  const eb = new TextEncoder().encode(b);
  let diff = ea.length ^ eb.length;
  for (let i = 0; i < Math.max(ea.length, eb.length); i++) diff |= (ea[i] ?? 0) ^ (eb[i] ?? 0);
  return diff === 0;
}

export function createApp(deps: Deps) {
  const { db, cfg, reader } = deps;
  const onPaid = (inv: Invoice) => notifyPaid(cfg, inv, deps.fetch ?? fetch);
  const app = new Hono();

  const isAdmin = (c: Context) => {
    const bearer = c.req.header("authorization")?.replace(/^Bearer\s+/i, "");
    const token = bearer ?? getCookie(c, COOKIE);
    return !!token && safeEqual(token, cfg.adminToken);
  };

  app.get("/healthz", (c) => c.json({ ok: true, chain: cfg.chain.key, pay_to: cfg.merchantAddress }));

  app.get("/", async (c) => {
    const admin = isAdmin(c);
    if (!admin && !cfg.publicCreate) return c.html(loginPage(cfg));
    return c.html(dashboardPage(cfg, { invoices: await listInvoices(db, 50), admin }));
  });

  app.post("/login", async (c) => {
    const body = await c.req.parseBody();
    const token = String(body.token ?? "");
    if (!safeEqual(token, cfg.adminToken)) return c.html(loginPage(cfg, "Wrong token"), 401);
    setCookie(c, COOKIE, token, { httpOnly: true, secure: new URL(c.req.url).protocol === "https:", sameSite: "Lax", path: "/", maxAge: 30 * 86400 });
    return c.redirect("/", 303);
  });

  app.post("/logout", (c) => {
    deleteCookie(c, COOKIE, { path: "/" });
    return c.redirect("/", 303);
  });

  app.post("/invoices", async (c) => {
    const admin = isAdmin(c);
    if (!admin && !cfg.publicCreate) return c.html(loginPage(cfg), 401);
    const body = await c.req.parseBody();
    try {
      const inv = await createInvoice(db, cfg, {
        amount: String(body.amount ?? ""),
        description: String(body.description ?? ""),
        customerEmail: String(body.customerEmail ?? ""),
        reference: String(body.reference ?? ""),
      });
      return c.redirect(`/i/${inv.id}`, 303);
    } catch (e) {
      if (!(e instanceof ValidationError)) throw e;
      return c.html(dashboardPage(cfg, { invoices: await listInvoices(db, 50), admin, error: e.message }), 400);
    }
  });

  app.get("/i/:id", async (c) => {
    const inv = await getInvoice(db, c.req.param("id"));
    if (!inv) return c.html(notFoundPage(cfg), 404);
    return c.html(paymentPage(cfg, inv));
  });

  app.get("/i/:id/qr.svg", async (c) => {
    const inv = await getInvoice(db, c.req.param("id"));
    if (!inv) return c.notFound();
    return c.body(qrSvg(eip681(inv, inv.chain_id)), 200, { "content-type": "image/svg+xml" });
  });

  app.get("/api/invoices", async (c) => {
    if (!isAdmin(c)) return c.json({ error: "unauthorized" }, 401);
    const rawLimit = c.req.query("limit") ?? "50";
    const parsedLimit = Number(rawLimit);
    if (!/^\d+$/.test(rawLimit) || !Number.isSafeInteger(parsedLimit) || parsedLimit < 1) {
      return c.json({ error: "limit must be a positive integer" }, 400);
    }
    const limit = Math.min(parsedLimit, 500);
    return c.json({ data: (await listInvoices(db, limit)).map((i) => publicInvoice(i, cfg)) });
  });

  app.post("/api/invoices", async (c) => {
    if (!isAdmin(c) && !cfg.publicCreate) return c.json({ error: "unauthorized" }, 401);
    let body: Record<string, unknown>;
    try {
      body = await c.req.json();
      if (body === null || typeof body !== "object" || Array.isArray(body)) {
        return c.json({ error: "Body must be a JSON object" }, 400);
      }
    } catch {
      return c.json({ error: "Body must be JSON" }, 400);
    }
    try {
      const inv = await createInvoice(db, cfg, {
        amount: String(body.amount ?? ""),
        description: String(body.description ?? ""),
        customerEmail: body.customer_email ? String(body.customer_email) : undefined,
        reference: body.reference ? String(body.reference) : undefined,
      });
      return c.json(publicInvoice(inv, cfg), 201);
    } catch (e) {
      if (e instanceof ValidationError) return c.json({ error: e.message }, 400);
      throw e;
    }
  });

  app.get("/api/invoices/:id", async (c) => {
    const inv = await getInvoice(db, c.req.param("id"));
    if (!inv) return c.json({ error: "not found" }, 404);
    return c.json(publicInvoice(inv, cfg));
  });

  /** Public, throttled: lets an open payment page trigger a scan so payments show up within seconds. */
  app.post("/api/invoices/:id/refresh", async (c) => {
    let inv = await getInvoice(db, c.req.param("id"));
    if (!inv) return c.json({ error: "not found" }, 404);
    if (inv.status === "pending") {
      try {
        const r = await scanIfStale(db, cfg, reader, async (paid) => {
          const p = onPaid(paid);
          if (deps.waitUntil) deps.waitUntil(p);
          else await p;
        });
        if (r?.paid.length) inv = (await getInvoice(db, inv.id))!;
      } catch (e) {
        console.error("[scan]", e);
      }
    }
    return c.json(publicInvoice(inv, cfg));
  });

  app.post("/api/scan", async (c) => {
    if (!isAdmin(c)) return c.json({ error: "unauthorized" }, 401);
    const r = await scan(db, cfg, reader, onPaid);
    return c.json({ ...r, paid: r.paid.map((i) => publicInvoice(i, cfg)) });
  });

  app.onError((err, c) => {
    console.error(err);
    return c.json({ error: "internal error" }, 500);
  });

  return app;
}
