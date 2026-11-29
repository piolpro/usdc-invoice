export type ChainKey = "base" | "base-sepolia";

export interface ChainInfo {
  key: ChainKey;
  id: number;
  name: string;
  usdc: `0x${string}`;
  rpcUrl: string;
  explorer: string;
  testnet: boolean;
}

export const CHAINS: Record<ChainKey, ChainInfo> = {
  base: {
    key: "base",
    id: 8453,
    name: "Base",
    usdc: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
    rpcUrl: "https://mainnet.base.org",
    explorer: "https://basescan.org",
    testnet: false,
  },
  "base-sepolia": {
    key: "base-sepolia",
    id: 84532,
    name: "Base Sepolia",
    usdc: "0x036CbD53842c5426634e7929541eC2318f3dCF7e",
    rpcUrl: "https://sepolia.base.org",
    explorer: "https://sepolia.basescan.org",
    testnet: true,
  },
};
