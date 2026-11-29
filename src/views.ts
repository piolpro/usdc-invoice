import { renderSVG } from "uqr";
import type { Config } from "./config";
import { formatUsdc } from "./amount";
import type { Invoice } from "./store";

export function esc(s: unknown): string {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

const CSS = `
*{box-sizing:border-box}body{margin:0;font:15px/1.5 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:#f4f6fb;color:#111827}
a{color:#2563eb}main{max-width:760px;margin:0 auto;padding:32px 16px}
header{display:flex;justify-content:space-between;align-items:center;margin-bottom:24px}header b{font-size:18px}
.card{background:#fff;border:1px solid #e5e7eb;border-radius:14px;padding:24px;margin-bottom:20px;box-shadow:0 1px 2px rgba(0,0,0,.04)}
label{display:block;font-weight:600;margin:12px 0 4px}input,textarea{width:100%;padding:10px 12px;border:1px solid #d1d5db;border-radius:8px;font:inherit}
button,.btn{display:inline-block;background:#2563eb;color:#fff;border:0;border-radius:8px;padding:10px 16px;font:inherit;font-weight:600;cursor:pointer;text-decoration:none}
button.secondary,.btn.secondary{background:#eef2ff;color:#1e40af}
table{width:100%;border-collapse:collapse}td,th{text-align:left;padding:8px 6px;border-bottom:1px solid #f0f0f0;font-size:14px}
.badge{display:inline-block;padding:2px 10px;border-radius:999px;font-size:12px;font-weight:700;text-transform:uppercase}
.pending{background:#fef3c7;color:#92400e}.paid{background:#dcfce7;color:#166534}.expired{background:#f3f4f6;color:#6b7280}
.amount{font-size:34px;font-weight:800;letter-spacing:-.5px}.muted{color:#6b7280}.mono{font-family:ui-monospace,Menlo,monospace;word-break:break-all}
.grid{display:grid;grid-template-columns:220px 1fr;gap:24px;align-items:start}@media(max-width:640px){.grid{grid-template-columns:1fr}}
.qr svg{width:100%;height:auto;border:1px solid #e5e7eb;border-radius:10px;padding:8px;background:#fff}
.row{display:flex;gap:8px;flex-wrap:wrap;margin-top:12px}.err{background:#fee2e2;color:#991b1b;padding:10px 12px;border-radius:8px}
.note{background:#eff6ff;color:#1e3a8a;padding:10px 12px;border-radius:8px;font-size:14px}
`;

export function layout(cfg: Config, title: string, body: string, head = ""): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title><style>${CSS}</style>${head}</head><body><main>
<header><b>${esc(cfg.businessName)}</b><span class="muted">USDC on ${esc(cfg.chain.name)}</span></header>
${body}
<p class="muted" style="text-align:center;font-size:13px">Powered by <a href="https://github.com/piolpro/usdc-invoice">usdc-invoice</a>, open source and self-hosted.</p>
</main></body></html>`;
}

export function loginPage(cfg: Config, error?: string): string {
  return layout(
    cfg,
    "Sign in",
    `<div class="card"><h2>Sign in</h2>${error ? `<p class="err">${esc(error)}</p>` : ""}
<form method="post" action="/login"><label for="token">Admin token</label><input id="token" name="token" type="password" required autocomplete="current-password">
<div class="row"><button type="submit">Sign in</button></div></form></div>`,
  );
}

export function dashboardPage(cfg: Config, opts: { invoices: Invoice[]; admin: boolean; error?: string }): string {
  const rows = opts.invoices
    .map(
      (i) => `<tr><td><a href="/i/${esc(i.id)}">${esc(i.id)}</a></td><td>${esc(i.description)}</td><td>${esc(formatUsdc(i.amount_due))}</td>
<td><span class="badge ${esc(i.status)}">${esc(i.status)}</span></td><td class="muted">${esc(new Date(i.created_at).toISOString().slice(0, 16).replace("T", " "))}</td></tr>`,
    )
    .join("");
  const demo = cfg.publicCreate
    ? `<p class="note">Demo mode on ${esc(cfg.chain.name)}: anyone can create an invoice and pay it with test USDC from <a href="https://faucet.circle.com">faucet.circle.com</a>. Nothing here is real money.</p>`
    : "";
  return layout(
    cfg,
    "Invoices",
    `${demo}<div class="card"><h2 style="margin-top:0">New invoice</h2>${opts.error ? `<p class="err">${esc(opts.error)}</p>` : ""}
<form method="post" action="/invoices">
<label for="amount">Amount (USDC)</label><input id="amount" name="amount" inputmode="decimal" placeholder="25.00" required pattern="\\d+(\\.\\d{1,2})?">
<label for="description">Description</label><input id="description" name="description" maxlength="500" placeholder="Logo design, March" required>
<label for="customerEmail">Customer email (optional, gets a receipt)</label><input id="customerEmail" name="customerEmail" type="email">
<label for="reference">Your reference (optional)</label><input id="reference" name="reference" maxlength="200" placeholder="order-1042">
<div class="row"><button type="submit">Create invoice</button></div></form></div>
<div class="card"><h2 style="margin-top:0">Recent invoices</h2>${rows ? `<table><thead><tr><th>ID</th><th>Description</th><th>USDC</th><th>Status</th><th>Created (UTC)</th></tr></thead><tbody>${rows}</tbody></table>` : `<p class="muted">No invoices yet.</p>`}
<p class="muted" style="font-size:13px">Receiving address: <span class="mono">${esc(cfg.merchantAddress)}</span></p>
${opts.admin ? `<form method="post" action="/logout"><button class="secondary" type="submit">Sign out</button></form>` : ""}</div>`,
  );
}

export function eip681(inv: Invoice, chainId: number): string {
  return `ethereum:${inv.token}@${chainId}/transfer?address=${inv.pay_to}&uint256=${inv.amount_due}`;
}

export function qrSvg(text: string): string {
  return renderSVG(text, { border: 1 });
}

export function paymentPage(cfg: Config, inv: Invoice): string {
  const due = formatUsdc(inv.amount_due);
  const uri = eip681(inv, inv.chain_id);
  const status = `<span id="status" class="badge ${esc(inv.status)}">${esc(inv.status)}</span>`;
  const paidBlock = inv.tx_hash
    ? `<p>Paid by <span class="mono">${esc(inv.payer)}</span> in <a href="${esc(cfg.chain.explorer)}/tx/${esc(inv.tx_hash)}">${esc(inv.tx_hash.slice(0, 10))}…</a></p>`
    : "";
  const body = `<div class="card">
<div style="display:flex;justify-content:space-between;align-items:center"><span class="muted">Invoice ${esc(inv.id)}</span>${status}</div>
<h2 style="margin:8px 0 4px">${esc(inv.description)}</h2>
${inv.reference ? `<p class="muted" style="margin:0">Ref: ${esc(inv.reference)}</p>` : ""}
<div class="amount" style="margin-top:12px">${esc(due)} USDC</div>
<p class="muted" style="margin-top:0">on ${esc(cfg.chain.name)} (chain ${inv.chain_id})${cfg.chain.testnet ? " · testnet" : ""}</p>
<div id="paid">${paidBlock}</div>
<div id="pay" ${inv.status === "pending" ? "" : 'style="display:none"'}>
<div class="grid"><div class="qr">${qrSvg(uri)}</div><div>
<p><b>Send exactly ${esc(due)} USDC</b> on ${esc(cfg.chain.name)} to:</p>
<p class="mono" id="addr">${esc(inv.pay_to)}</p>
<p class="muted" style="font-size:13px">The last digits of the amount identify this invoice, so send the exact amount in one transfer. USDC token: <span class="mono">${esc(inv.token)}</span></p>
<div class="row"><button id="wallet" type="button">Pay with browser wallet</button><a class="btn secondary" href="${esc(uri)}">Open in wallet app</a>
<button class="secondary" type="button" onclick="navigator.clipboard.writeText('${esc(inv.pay_to)}')">Copy address</button></div>
<p id="msg" class="muted" style="font-size:13px"></p>
<p class="muted" style="font-size:13px">Expires ${esc(new Date(inv.expires_at).toUTCString())}. This page updates by itself once the payment is confirmed on-chain.</p>
</div></div></div></div>
<script>
(function(){
var id=${JSON.stringify(inv.id)},chainId=${inv.chain_id},token=${JSON.stringify(inv.token)},to=${JSON.stringify(inv.pay_to)},amount=${JSON.stringify(inv.amount_due)},explorer=${JSON.stringify(cfg.chain.explorer)};
var msg=document.getElementById('msg');
function pad(h){return h.replace(/^0x/,'').toLowerCase().padStart(64,'0')}
document.getElementById('wallet').onclick=async function(){
  var eth=window.ethereum;if(!eth){msg.textContent='No browser wallet found. Scan the QR code or send manually.';return}
  try{
    var accts=await eth.request({method:'eth_requestAccounts'});
    var hex='0x'+chainId.toString(16);
    try{await eth.request({method:'wallet_switchEthereumChain',params:[{chainId:hex}]})}catch(e){msg.textContent='Switch your wallet to chain '+chainId+' and try again.';return}
    var data='0xa9059cbb'+pad(to)+pad(BigInt(amount).toString(16));
    var tx=await eth.request({method:'eth_sendTransaction',params:[{from:accts[0],to:token,data:data}]});
    msg.innerHTML='Sent: <a href="'+explorer+'/tx/'+tx+'">'+tx.slice(0,10)+'…</a>. Waiting for confirmation…';
  }catch(e){msg.textContent=(e&&e.message)||String(e)}
};
async function poll(){
  try{
    var r=await fetch('/api/invoices/'+id+'/refresh',{method:'POST'});var j=await r.json();
    var s=document.getElementById('status');s.textContent=j.status;s.className='badge '+j.status;
    if(j.status==='paid'){document.getElementById('pay').style.display='none';
      document.getElementById('paid').innerHTML='<p>Paid by <span class="mono">'+j.payer+'</span> in <a href="'+j.explorer_url+'">'+j.tx_hash.slice(0,10)+'…</a></p>';return}
    if(j.status==='expired'){document.getElementById('pay').style.display='none';return}
  }catch(e){}
  setTimeout(poll,5000);
}
${inv.status === "pending" ? "setTimeout(poll,3000);" : ""}
})();
</script>`;
  return layout(cfg, `Invoice ${inv.id}: ${due} USDC`, body);
}

export function notFoundPage(cfg: Config): string {
  return layout(cfg, "Not found", `<div class="card"><h2>Invoice not found</h2><p><a href="/">Back</a></p></div>`);
}
