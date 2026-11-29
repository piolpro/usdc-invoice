CREATE TABLE IF NOT EXISTS invoices (
  id TEXT PRIMARY KEY,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  description TEXT NOT NULL,
  customer_email TEXT,
  reference TEXT,
  amount TEXT NOT NULL,
  amount_due TEXT NOT NULL,
  chain_id INTEGER NOT NULL,
  token TEXT NOT NULL,
  pay_to TEXT NOT NULL,
  paid_at INTEGER,
  tx_hash TEXT,
  log_index INTEGER,
  payer TEXT,
  block_number INTEGER
);

-- Each pending invoice owns a unique amount, which is how a transfer is matched to it.
CREATE UNIQUE INDEX IF NOT EXISTS invoices_pending_amount
  ON invoices (chain_id, token, pay_to, amount_due) WHERE status = 'pending';

-- A single on-chain transfer can settle at most one invoice.
CREATE UNIQUE INDEX IF NOT EXISTS invoices_payment ON invoices (tx_hash, log_index);

CREATE INDEX IF NOT EXISTS invoices_created ON invoices (created_at);

CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
