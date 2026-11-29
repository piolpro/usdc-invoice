import { serve } from "@hono/node-server";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { createApp } from "./app";
import { loadConfig } from "./config";
import { sqliteDb } from "./db-sqlite";
import { notifyPaid } from "./notify";
import { scan, viemReader } from "./scanner";

const cfg = loadConfig(process.env);
const db = sqliteDb(process.env.DATABASE_PATH ?? "./data/usdc-invoice.db");
const here = dirname(fileURLToPath(import.meta.url));
db.migrate(process.env.MIGRATIONS_DIR ?? join(here, "..", "migrations"));

const reader = viemReader(cfg);
const app = createApp({ db, cfg, reader });
const port = Number(process.env.PORT ?? 8787);
serve({ fetch: app.fetch, port, hostname: process.env.HOST ?? "0.0.0.0" }, () => {
  console.log(`usdc-invoice on http://localhost:${port} (${cfg.chain.name}, paying to ${cfg.merchantAddress})`);
});

const intervalMs = Number(process.env.SCAN_INTERVAL_SECONDS ?? 15) * 1000;
let running = false;
async function tick() {
  if (running) return;
  running = true;
  try {
    const r = await scan(db, cfg, reader, (inv) => notifyPaid(cfg, inv));
    if (r.paid.length) console.log(`[scan] marked ${r.paid.length} invoice(s) paid: ${r.paid.map((i) => i.id).join(", ")}`);
  } catch (e) {
    console.error("[scan]", (e as Error).message);
  } finally {
    running = false;
  }
}
void tick();
setInterval(tick, intervalMs);
