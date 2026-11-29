# usdc-invoice

Self-hosted USDC invoicing on [Base](https://base.org). Create an invoice, send the payer a link, and the payment is detected on-chain and marked paid automatically. You get a webhook and/or an email when it lands.

- **No middleman, no custody.** Payments go straight from the payer's wallet to your address. The app only reads the chain.
- **Automatic matching.** Each open invoice gets a unique amount (e.g. `25.000137` USDC), so a plain USDC transfer is enough to identify which invoice it pays. No smart contract, no memo field.
- **Runs anywhere.** Deploy to Cloudflare Workers + D1 (free tier is plenty) or run it with Node/Docker and SQLite.
- **Payer-friendly page.** QR code (EIP-681), "pay with browser wallet" button, copyable address, and a live status that flips to paid on its own.
- **Integrations.** Signed `invoice.paid` webhook, emails via [Resend](https://resend.com), and a small JSON API.

Live demo (Base Sepolia testnet, anyone can create invoices): https://usdc-invoice-demo.piolpro2000.workers.dev

## How it works

1. You create an invoice for `25` USDC. The app stores it with `amount_due = 25.000137`: the requested amount plus an offset of 1-9999 micro-USDC that no other open invoice on your address is using.
2. The payer opens `/i/<id>` and sends exactly `25.000137` USDC on Base to your address (by QR, browser wallet or by hand).
3. A scanner reads USDC `Transfer` logs to your address (`eth_getLogs`, in block chunks, resuming from the last scanned block). A transfer whose value equals an open invoice's `amount_due` marks it paid, records the tx hash, payer and block, and sends notifications.
4. The scanner runs on a schedule (Cloudflare cron every minute, or every 15s under Node), and an open payment page also triggers a throttled scan, so the payer usually sees "paid" seconds after the block is confirmed.

Safety rules in the matcher:

- Only transfers of the configured USDC contract to your address count, after `CONFIRMATIONS` blocks.
- One transfer (tx hash + log index) can settle at most one invoice, enforced by a unique index.
- A transfer in a block older than the invoice is ignored.
- Expired invoices (default 72h) are never matched, and their amount slot is freed.
- Underpayments, overpayments and split payments are not matched automatically. They still arrive in your wallet; reconcile them by hand.

## Quick start (Node)

Requires Node 22.5+ (uses the built-in `node:sqlite`).

```bash
git clone https://github.com/piolpro/usdc-invoice && cd usdc-invoice
npm install
cp .env.example .env   # set MERCHANT_ADDRESS and ADMIN_TOKEN
set -a && . ./.env && set +a
npm start              # http://localhost:8787
```

Open the app, sign in with `ADMIN_TOKEN`, and create an invoice. Data lives in `./data/usdc-invoice.db`.

### Docker

```bash
docker build -t usdc-invoice .
docker run -d -p 8787:8787 -v usdc-invoice-data:/data \
  -e MERCHANT_ADDRESS=0xYourAddress -e ADMIN_TOKEN=$(openssl rand -hex 24) \
  -e CHAIN=base usdc-invoice
```

Put it behind HTTPS (Caddy, nginx, Cloudflare Tunnel) and set `BASE_URL` so links in webhooks and emails are absolute.

## Deploy to Cloudflare Workers

```bash
npm install
npx wrangler login
npx wrangler d1 create usdc-invoice        # copy the database_id into wrangler.toml
npx wrangler d1 migrations apply usdc-invoice --remote
# set MERCHANT_ADDRESS and CHAIN under [vars] in wrangler.toml, then:
npx wrangler secret put ADMIN_TOKEN
npx wrangler deploy
```

`wrangler.toml` already declares the D1 binding and a `* * * * *` cron trigger for the scanner.

## Configuration

| Variable | Default | Description |
| --- | --- | --- |
| `MERCHANT_ADDRESS` | required | Address that receives USDC. |
| `ADMIN_TOKEN` | required | Admin password for the dashboard and API (16+ chars). |
| `CHAIN` | `base-sepolia` | `base` for mainnet, `base-sepolia` for testnet. |
| `RPC_URL` | public Base RPC | Use a provider (Alchemy, QuickNode, ...) for production. |
| `USDC_ADDRESS` | Circle USDC for the chain | Override the token contract. |
| `CONFIRMATIONS` | `1` testnet, `3` mainnet | Blocks before a transfer counts. |
| `INVOICE_TTL_HOURS` | `72` | Open invoices expire after this. |
| `PUBLIC_CREATE` | `false` | Let anyone create invoices without the token (demos only). |
| `BUSINESS_NAME` | `usdc-invoice` | Shown on pages and in receipts. |
| `BASE_URL` | none | Public URL, used for absolute links. |
| `WEBHOOK_URL` / `WEBHOOK_SECRET` | none | `invoice.paid` webhook, HMAC-signed when a secret is set. |
| `RESEND_API_KEY` / `EMAIL_FROM` / `NOTIFY_EMAIL` | none | Email to you on payment, plus a receipt to the customer's email if the invoice has one. |
| `SCAN_CHUNK_BLOCKS` | `200` | Block range per `eth_getLogs` call (the public Base RPCs allow 200). The scanner halves it automatically when an RPC rejects the range. |
| `START_BLOCK_LOOKBACK` | `1000` | On first run, how many blocks back to start scanning. |
| `SCAN_INTERVAL_SECONDS` | `15` | Node only. |
| `DATABASE_PATH` / `PORT` / `HOST` | `./data/usdc-invoice.db` / `8787` / `0.0.0.0` | Node only. |

## API

Authenticate with `Authorization: Bearer $ADMIN_TOKEN`.

```bash
# create
curl -X POST $URL/api/invoices -H "authorization: Bearer $ADMIN_TOKEN" -H 'content-type: application/json' \
  -d '{"amount":"25","description":"Logo design","reference":"order-1042","customer_email":"client@example.com"}'
# -> 201 {"id":"k3m9...","amount_due":"25.000137","pay_url":"https://.../i/k3m9...","status":"pending",...}

curl $URL/api/invoices/<id>                                          # public status
curl $URL/api/invoices -H "authorization: Bearer $ADMIN_TOKEN"       # list
curl -X POST $URL/api/scan -H "authorization: Bearer $ADMIN_TOKEN"   # scan now
```

## Webhook

```http
POST <WEBHOOK_URL>
content-type: application/json
x-usdc-invoice-signature: sha256=<hex HMAC-SHA256 of the raw body with WEBHOOK_SECRET>

{"type":"invoice.paid","created_at":"...","data":{"id":"...","status":"paid","amount_due":"25.000137","tx_hash":"0x...","payer":"0x...","explorer_url":"https://basescan.org/tx/0x...", ...}}
```

Verify it in Node:

```js
import { createHmac, timingSafeEqual } from "node:crypto";
const expected = "sha256=" + createHmac("sha256", process.env.WEBHOOK_SECRET).update(rawBody).digest("hex");
const ok = timingSafeEqual(Buffer.from(expected), Buffer.from(req.headers["x-usdc-invoice-signature"]));
```

Failed notifications are logged and never change the invoice's paid state.

## Development

```bash
npm test           # vitest: store, scanner, notifications, HTTP routes
npm run typecheck
npm run dev        # Node with reload
npm run worker:dev # local Worker with a local D1
```

## License

MIT
