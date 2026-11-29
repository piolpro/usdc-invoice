// Pays an invoice from a funded test wallet: PAYER_PRIVATE_KEY=0x... npx tsx scripts/pay.ts <invoice-url>
import { createWalletClient, createPublicClient, http, erc20Abi, formatUnits } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { base, baseSepolia } from "viem/chains";

const url = process.argv[2];
const key = process.env.PAYER_PRIVATE_KEY as `0x${string}` | undefined;
if (!url || !key) {
  console.error("usage: PAYER_PRIVATE_KEY=0x... npx tsx scripts/pay.ts https://host/i/<id>");
  process.exit(1);
}
const u = new URL(url);
const id = u.pathname.split("/").filter(Boolean).pop();
const inv = (await (await fetch(`${u.origin}/api/invoices/${id}`)).json()) as {
  status: string; chain_id: number; token: `0x${string}`; pay_to: `0x${string}`; amount_due_units: string; amount_due: string;
};
if (inv.status !== "pending") throw new Error(`invoice is ${inv.status}`);
const chain = inv.chain_id === base.id ? base : baseSepolia;
const account = privateKeyToAccount(key);
const pub = createPublicClient({ chain, transport: http(process.env.RPC_URL) });
const wallet = createWalletClient({ chain, account, transport: http(process.env.RPC_URL) });
const bal = await pub.readContract({ address: inv.token, abi: erc20Abi, functionName: "balanceOf", args: [account.address] });
console.log(`payer ${account.address} has ${formatUnits(bal, 6)} USDC; paying ${inv.amount_due} USDC to ${inv.pay_to} on ${chain.name}`);
const hash = await wallet.writeContract({ address: inv.token, abi: erc20Abi, functionName: "transfer", args: [inv.pay_to, BigInt(inv.amount_due_units)] });
console.log(`tx ${hash}`);
const receipt = await pub.waitForTransactionReceipt({ hash });
console.log(`mined in block ${receipt.blockNumber} (${receipt.status})`);
for (let i = 0; i < 40; i++) {
  const s = (await (await fetch(`${u.origin}/api/invoices/${id}/refresh`, { method: "POST" })).json()) as { status: string; tx_hash: string | null };
  if (s.status === "paid") {
    console.log(`invoice ${id} is paid (tx ${s.tx_hash})`);
    process.exit(0);
  }
  await new Promise((r) => setTimeout(r, 5000));
}
throw new Error("invoice not marked paid within 200s");
