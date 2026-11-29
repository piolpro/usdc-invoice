import { createPublicClient, getAddress, http, parseAbiItem } from "viem";
import type { Config } from "./config";
import type { Db } from "./db";
import { expireInvoices, getMeta, setMeta, type Invoice } from "./store";

export interface Transfer {
  txHash: string;
  logIndex: number;
  from: string;
  to: string;
  value: bigint;
  blockNumber: bigint;
}

export interface ChainReader {
  getBlockNumber(): Promise<bigint>;
  /** USDC transfers to the merchant address in [fromBlock, toBlock]. */
  getTransfers(fromBlock: bigint, toBlock: bigint): Promise<Transfer[]>;
  getBlockTimestampMs(blockNumber: bigint): Promise<number>;
}

const TRANSFER = parseAbiItem("event Transfer(address indexed from, address indexed to, uint256 value)");

export function viemReader(cfg: Config): ChainReader {
  const client = createPublicClient({ transport: http(cfg.rpcUrl, { retryCount: 2, timeout: 15_000 }) });
  return {
    getBlockNumber: () => client.getBlockNumber(),
    async getTransfers(fromBlock, toBlock) {
      const logs = await client.getLogs({
        address: cfg.usdcAddress,
        event: TRANSFER,
        args: { to: cfg.merchantAddress },
        fromBlock,
        toBlock,
      });
      return logs
        .filter((l) => !l.removed && l.transactionHash && l.logIndex !== null && l.blockNumber !== null)
        .map((l) => ({
          txHash: l.transactionHash!,
          logIndex: l.logIndex!,
          from: getAddress(l.args.from!),
          to: getAddress(l.args.to!),
          value: l.args.value!,
          blockNumber: l.blockNumber!,
        }));
    },
    async getBlockTimestampMs(blockNumber) {
      const b = await client.getBlock({ blockNumber });
      return Number(b.timestamp) * 1000;
    },
  };
}

export interface ScanResult {
  fromBlock: string | null;
  toBlock: string | null;
  transfers: number;
  paid: Invoice[];
  expired: number;
}

const LAST_BLOCK = "last_scanned_block";
const LAST_SCAN_AT = "last_scan_at";
/** Clock skew allowed between invoice creation and the block that paid it. */
const CREATED_SKEW_MS = 120_000;

export async function scan(
  db: Db,
  cfg: Config,
  reader: ChainReader,
  onPaid: (inv: Invoice) => Promise<unknown> = async () => {},
  opts: { now?: number; maxChunks?: number } = {},
): Promise<ScanResult> {
  const now = opts.now ?? Date.now();
  await setMeta(db, LAST_SCAN_AT, String(now));
  const head = await reader.getBlockNumber();
  const safe = head - cfg.confirmations + 1n;
  const stored = await getMeta(db, LAST_BLOCK);
  let next = stored !== null ? BigInt(stored) + 1n : safe - cfg.startBlockLookback;
  if (next < 0n) next = 0n;
  const result: ScanResult = { fromBlock: null, toBlock: null, transfers: 0, paid: [], expired: 0 };

  const maxChunks = opts.maxChunks ?? 25;
  let chunk = cfg.scanChunkBlocks;
  for (let i = 0; i < maxChunks && next <= safe; i++) {
    const to = next + chunk - 1n < safe ? next + chunk - 1n : safe;
    let transfers: Transfer[];
    try {
      transfers = await reader.getTransfers(next, to);
    } catch (e) {
      // Many RPCs cap the eth_getLogs block range; shrink the window and retry.
      if (chunk > 1n && isRangeLimitError(e)) {
        chunk = chunk / 2n;
        i--;
        continue;
      }
      throw e;
    }
    result.fromBlock ??= next.toString();
    result.toBlock = to.toString();
    result.transfers += transfers.length;
    for (const t of transfers) {
      const inv = await matchTransfer(db, cfg, reader, t);
      if (inv) {
        result.paid.push(inv);
        await onPaid(inv);
      }
    }
    await setMeta(db, LAST_BLOCK, to.toString());
    next = to + 1n;
  }
  result.expired = await expireInvoices(db, now);
  return result;
}

export function isRangeLimitError(e: unknown): boolean {
  const msg = String((e as Error)?.message ?? e) + String((e as { details?: string })?.details ?? "");
  return /413|range|too many|limit|exceed/i.test(msg);
}

async function matchTransfer(db: Db, cfg: Config, reader: ChainReader, t: Transfer): Promise<Invoice | null> {
  if (getAddress(t.to) !== cfg.merchantAddress) return null;
  const inv = await db.first<Invoice>(
    "SELECT * FROM invoices WHERE status = 'pending' AND chain_id = ? AND token = ? AND pay_to = ? AND amount_due = ?",
    [cfg.chain.id, cfg.usdcAddress, cfg.merchantAddress, t.value.toString()],
  );
  if (!inv) return null;
  const blockTs = await reader.getBlockTimestampMs(t.blockNumber);
  if (blockTs + CREATED_SKEW_MS < inv.created_at) return null;
  const paidAt = Date.now();
  const r = await db.run(
    `UPDATE invoices SET status = 'paid', paid_at = ?, tx_hash = ?, log_index = ?, payer = ?, block_number = ?
     WHERE id = ? AND status = 'pending'
       AND NOT EXISTS (SELECT 1 FROM invoices WHERE tx_hash = ? AND log_index = ?)`,
    [paidAt, t.txHash, t.logIndex, t.from, Number(t.blockNumber), inv.id, t.txHash, t.logIndex],
  );
  if (r.changes !== 1) return null;
  return { ...inv, status: "paid", paid_at: paidAt, tx_hash: t.txHash, log_index: t.logIndex, payer: t.from, block_number: Number(t.blockNumber) };
}

/** Runs a scan unless one ran within `minIntervalMs`. Used by the payment page so payments show up fast. */
export async function scanIfStale(
  db: Db,
  cfg: Config,
  reader: ChainReader,
  onPaid: (inv: Invoice) => Promise<unknown>,
  minIntervalMs = 10_000,
  now = Date.now(),
): Promise<ScanResult | null> {
  const last = Number((await getMeta(db, LAST_SCAN_AT)) ?? 0);
  if (now - last < minIntervalMs) return null;
  return scan(db, cfg, reader, onPaid, { now, maxChunks: 3 });
}
