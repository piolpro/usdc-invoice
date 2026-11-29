import { getAddress, isAddress } from "viem";
import { CHAINS, type ChainInfo, type ChainKey } from "./chains";

export interface Config {
  chain: ChainInfo;
  merchantAddress: `0x${string}`;
  usdcAddress: `0x${string}`;
  rpcUrl: string;
  adminToken: string;
  /** Allow anyone to create invoices without the admin token (demo deployments). */
  publicCreate: boolean;
  confirmations: bigint;
  invoiceTtlMs: number;
  scanChunkBlocks: bigint;
  startBlockLookback: bigint;
  businessName: string;
  baseUrl?: string;
  webhookUrl?: string;
  webhookSecret?: string;
  resendApiKey?: string;
  emailFrom?: string;
  notifyEmail?: string;
}

export type Env = Record<string, string | undefined>;

function bool(v: string | undefined): boolean {
  return v !== undefined && ["1", "true", "yes", "on"].includes(v.trim().toLowerCase());
}

function int(v: string | undefined, fallback: number, name: string): number {
  if (v === undefined || v.trim() === "") return fallback;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0) throw new Error(`${name} must be a non-negative integer`);
  return n;
}

function opt(v: string | undefined): string | undefined {
  const t = v?.trim();
  return t ? t : undefined;
}

export function loadConfig(env: Env): Config {
  const chainKey = (opt(env.CHAIN) ?? "base-sepolia") as ChainKey;
  const chain = CHAINS[chainKey];
  if (!chain) throw new Error(`CHAIN must be one of: ${Object.keys(CHAINS).join(", ")}`);

  const merchant = opt(env.MERCHANT_ADDRESS);
  if (!merchant || !isAddress(merchant)) throw new Error("MERCHANT_ADDRESS must be a valid EVM address");

  const adminToken = opt(env.ADMIN_TOKEN);
  if (!adminToken || adminToken.length < 16) throw new Error("ADMIN_TOKEN must be set (at least 16 characters)");

  const usdc = opt(env.USDC_ADDRESS) ?? chain.usdc;
  if (!isAddress(usdc)) throw new Error("USDC_ADDRESS must be a valid EVM address");

  return {
    chain,
    merchantAddress: getAddress(merchant),
    usdcAddress: getAddress(usdc),
    rpcUrl: opt(env.RPC_URL) ?? chain.rpcUrl,
    adminToken,
    publicCreate: bool(env.PUBLIC_CREATE),
    confirmations: BigInt(int(env.CONFIRMATIONS, chain.testnet ? 1 : 3, "CONFIRMATIONS")),
    invoiceTtlMs: int(env.INVOICE_TTL_HOURS, 72, "INVOICE_TTL_HOURS") * 3600_000,
    scanChunkBlocks: BigInt(int(env.SCAN_CHUNK_BLOCKS, 2000, "SCAN_CHUNK_BLOCKS") || 2000),
    startBlockLookback: BigInt(int(env.START_BLOCK_LOOKBACK, 1000, "START_BLOCK_LOOKBACK")),
    businessName: opt(env.BUSINESS_NAME) ?? "usdc-invoice",
    baseUrl: opt(env.BASE_URL)?.replace(/\/+$/, ""),
    webhookUrl: opt(env.WEBHOOK_URL),
    webhookSecret: opt(env.WEBHOOK_SECRET),
    resendApiKey: opt(env.RESEND_API_KEY),
    emailFrom: opt(env.EMAIL_FROM),
    notifyEmail: opt(env.NOTIFY_EMAIL),
  };
}
