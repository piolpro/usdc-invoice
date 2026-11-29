import { createApp } from "./app";
import { loadConfig, type Env } from "./config";
import { d1Db } from "./db";
import { notifyPaid } from "./notify";
import { scan, viemReader } from "./scanner";

interface WorkerEnv {
  DB: D1Database;
  [key: string]: unknown;
}

function strings(env: WorkerEnv): Env {
  const out: Env = {};
  for (const [k, v] of Object.entries(env)) if (typeof v === "string") out[k] = v;
  return out;
}

export default {
  async fetch(req: Request, env: WorkerEnv, ctx: ExecutionContext): Promise<Response> {
    const cfg = loadConfig(strings(env));
    const app = createApp({ db: d1Db(env.DB), cfg, reader: viemReader(cfg), waitUntil: (p) => ctx.waitUntil(p) });
    return app.fetch(req);
  },
  async scheduled(_evt: ScheduledController, env: WorkerEnv, _ctx: ExecutionContext): Promise<void> {
    const cfg = loadConfig(strings(env));
    const r = await scan(d1Db(env.DB), cfg, viemReader(cfg), (inv) => notifyPaid(cfg, inv));
    console.log(`[scan] blocks ${r.fromBlock}-${r.toBlock}, transfers ${r.transfers}, paid ${r.paid.length}, expired ${r.expired}`);
  },
};
