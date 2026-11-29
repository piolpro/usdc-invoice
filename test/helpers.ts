import { fileURLToPath } from "node:url";
import { loadConfig, type Config } from "../src/config";
import { sqliteDb } from "../src/db-sqlite";
import type { ChainReader, Transfer } from "../src/scanner";

export const MERCHANT = "0xA08b0829305Aeb58aae50FACF6e7c4054Db12F85";
export const PAYER = "0x6437381C431FC6BFB355f82c071B5BCE3764F91C";
export const ADMIN = "test-admin-token-123456";

export function testConfig(over: Record<string, string> = {}): Config {
  return loadConfig({ CHAIN: "base-sepolia", MERCHANT_ADDRESS: MERCHANT, ADMIN_TOKEN: ADMIN, ...over });
}

export function testDb() {
  const db = sqliteDb(":memory:");
  db.migrate(fileURLToPath(new URL("../migrations", import.meta.url)));
  return db;
}

export class FakeChain implements ChainReader {
  head = 100n;
  transfers: Transfer[] = [];
  blockTimes = new Map<bigint, number>();
  calls: [bigint, bigint][] = [];
  async getBlockNumber() {
    return this.head;
  }
  async getTransfers(from: bigint, to: bigint) {
    this.calls.push([from, to]);
    return this.transfers.filter((t) => t.blockNumber >= from && t.blockNumber <= to);
  }
  async getBlockTimestampMs(n: bigint) {
    return this.blockTimes.get(n) ?? Date.now();
  }
  pay(value: bigint | string, block: bigint, opts: Partial<Transfer> = {}) {
    const t: Transfer = {
      txHash: `0x${(this.transfers.length + 1).toString(16).padStart(64, "0")}`,
      logIndex: 0,
      from: PAYER,
      to: MERCHANT,
      value: BigInt(value),
      blockNumber: block,
      ...opts,
    };
    this.transfers.push(t);
    return t;
  }
}
