import pg from 'pg';

// Return DATE columns as plain 'YYYY-MM-DD' strings instead of JS Dates.
pg.types.setTypeParser(1082, (v) => v);

let pool;
let schemaReady;

export function getPool() {
  if (!pool) {
    pool = new pg.Pool({
      connectionString: process.env.DATABASE_URL,
      ssl: process.env.PGSSL === 'off' ? false : { rejectUnauthorized: false },
      max: Number(process.env.PG_POOL_MAX) || 1,
      idleTimeoutMillis: 60_000,
      connectionTimeoutMillis: 8_000,
    });
    pool.on('error', (err) => console.error('[pg] idle connection dropped:', err.message));
  }
  return pool;
}

export async function q(text, params = []) {
  const res = await getPool().query(text, params);
  return res.rows;
}

export async function one(text, params = []) {
  const rows = await q(text, params);
  return rows[0] || null;
}

export const STAGES = ['design', 'fabric', 'cutting', 'stitching', 'branding', 'qc', 'delivery'];

const SCHEMA = `
CREATE TABLE IF NOT EXISTS app_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- Customers. "source" is how the customer found us; required at entry.
CREATE TABLE IF NOT EXISTS companies (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  industry TEXT,
  phone TEXT,
  email TEXT,
  address TEXT,
  trn TEXT,
  source TEXT NOT NULL CHECK (source IN ('website','walk_in','ads','referral')),
  source_detail TEXT,
  referred_by TEXT,
  credit_allowed BOOLEAN NOT NULL DEFAULT false,
  owner_id INT,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin','sales','service','finance','production','client')),
  company_id INT REFERENCES companies(id) ON DELETE CASCADE,
  lang TEXT NOT NULL DEFAULT 'ar',
  must_change_password BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_login_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS contacts (
  id SERIAL PRIMARY KEY,
  company_id INT REFERENCES companies(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  email TEXT,
  phone TEXT,
  title TEXT,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS deals (
  id SERIAL PRIMARY KEY,
  title TEXT NOT NULL,
  company_id INT REFERENCES companies(id) ON DELETE CASCADE,
  contact_id INT REFERENCES contacts(id) ON DELETE SET NULL,
  owner_id INT REFERENCES users(id) ON DELETE SET NULL,
  value NUMERIC(14,2) NOT NULL DEFAULT 0,
  stage TEXT NOT NULL DEFAULT 'new'
    CHECK (stage IN ('new','requirements','quoted','won','lost')),
  requirements TEXT,
  expected_close DATE,
  notes TEXT,
  position DOUBLE PRECISION NOT NULL DEFAULT 0,
  closed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS activities (
  id SERIAL PRIMARY KEY,
  company_id INT REFERENCES companies(id) ON DELETE CASCADE,
  deal_id INT REFERENCES deals(id) ON DELETE CASCADE,
  user_id INT REFERENCES users(id) ON DELETE SET NULL,
  type TEXT NOT NULL DEFAULT 'note' CHECK (type IN ('note','call','email','meeting')),
  body TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE SEQUENCE IF NOT EXISTS quote_seq;
CREATE SEQUENCE IF NOT EXISTS order_seq;

-- Projects = production orders. Every order belongs to a customer (company).
CREATE TABLE IF NOT EXISTS projects (
  id SERIAL PRIMARY KEY,
  number TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  company_id INT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  deal_id INT REFERENCES deals(id) ON DELETE SET NULL,
  quote_id INT,
  manager_id INT REFERENCES users(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active','on_hold','completed','cancelled')),
  start_date DATE,
  due_date DATE,
  subtotal NUMERIC(14,2) NOT NULL DEFAULT 0,
  discount NUMERIC(14,2) NOT NULL DEFAULT 0,
  vat_rate NUMERIC(5,2) NOT NULL DEFAULT 5,
  total NUMERIC(14,2) NOT NULL DEFAULT 0,
  deposit_percent NUMERIC(5,2) NOT NULL DEFAULT 50,
  notes TEXT,
  share_token TEXT UNIQUE,
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS quotes (
  id SERIAL PRIMARY KEY,
  number TEXT NOT NULL,
  version INT NOT NULL DEFAULT 1,
  title TEXT NOT NULL,
  deal_id INT REFERENCES deals(id) ON DELETE SET NULL,
  company_id INT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft','sent','accepted','rejected','superseded')),
  valid_until DATE,
  discount NUMERIC(14,2) NOT NULL DEFAULT 0,
  vat_rate NUMERIC(5,2) NOT NULL DEFAULT 5,
  deposit_percent NUMERIC(5,2) NOT NULL DEFAULT 50,
  delivery_days INT,
  notes TEXT,
  terms TEXT,
  client_note TEXT,
  source_project_id INT REFERENCES projects(id) ON DELETE SET NULL,
  created_by INT REFERENCES users(id) ON DELETE SET NULL,
  sent_at TIMESTAMPTZ,
  decided_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (number, version)
);

CREATE TABLE IF NOT EXISTS quote_items (
  id SERIAL PRIMARY KEY,
  quote_id INT NOT NULL REFERENCES quotes(id) ON DELETE CASCADE,
  item TEXT NOT NULL,
  fabric TEXT,
  color TEXT,
  branding TEXT,
  qty INT NOT NULL DEFAULT 1,
  unit_price NUMERIC(14,2) NOT NULL DEFAULT 0,
  position INT NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS order_items (
  id SERIAL PRIMARY KEY,
  project_id INT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  item TEXT NOT NULL,
  fabric TEXT,
  color TEXT,
  branding TEXT,
  qty INT NOT NULL DEFAULT 1,
  unit_price NUMERIC(14,2) NOT NULL DEFAULT 0,
  position INT NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS order_stages (
  id SERIAL PRIMARY KEY,
  project_id INT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  stage TEXT NOT NULL CHECK (stage IN ('design','fabric','cutting','stitching','branding','qc','delivery')),
  position INT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','in_progress','done')),
  assignee_id INT REFERENCES users(id) ON DELETE SET NULL,
  due_date DATE,
  started_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  note TEXT,
  approval TEXT NOT NULL DEFAULT 'none'
    CHECK (approval IN ('none','in_review','approved','changes_requested')),
  client_feedback TEXT,
  reviewed_at TIMESTAMPTZ,
  UNIQUE (project_id, stage)
);

CREATE TABLE IF NOT EXISTS measurements (
  id SERIAL PRIMARY KEY,
  project_id INT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  employee TEXT NOT NULL,
  department TEXT,
  gender TEXT,
  item TEXT,
  size TEXT,
  qty INT NOT NULL DEFAULT 1,
  chest NUMERIC(6,1), waist NUMERIC(6,1), hip NUMERIC(6,1),
  shoulder NUMERIC(6,1), sleeve NUMERIC(6,1), length NUMERIC(6,1),
  notes TEXT,
  position INT NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS fabrics (
  id SERIAL PRIMARY KEY,
  project_id INT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  fabric TEXT NOT NULL,
  code TEXT,
  color TEXT,
  supplier TEXT,
  meters NUMERIC(10,2),
  cost_per_meter NUMERIC(12,2),
  status TEXT NOT NULL DEFAULT 'needed' CHECK (status IN ('needed','ordered','received')),
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS payments (
  id SERIAL PRIMARY KEY,
  project_id INT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  amount NUMERIC(14,2) NOT NULL,
  method TEXT NOT NULL DEFAULT 'transfer' CHECK (method IN ('cash','transfer','card','cheque')),
  paid_on DATE NOT NULL DEFAULT current_date,
  reference TEXT,
  notes TEXT,
  created_by INT REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS deliveries (
  id SERIAL PRIMARY KEY,
  project_id INT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  delivered_on DATE NOT NULL DEFAULT current_date,
  qty INT NOT NULL,
  notes TEXT,
  created_by INT REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS comments (
  id SERIAL PRIMARY KEY,
  project_id INT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  user_id INT REFERENCES users(id) ON DELETE SET NULL,
  body TEXT NOT NULL,
  internal BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS files (
  id SERIAL PRIMARY KEY,
  project_id INT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  uploaded_by INT REFERENCES users(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  key TEXT NOT NULL,
  size BIGINT,
  mime TEXT,
  stage TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_contacts_company ON contacts(company_id);
CREATE INDEX IF NOT EXISTS idx_deals_stage ON deals(stage);
CREATE INDEX IF NOT EXISTS idx_activities_company ON activities(company_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_projects_company ON projects(company_id);
CREATE INDEX IF NOT EXISTS idx_quotes_company ON quotes(company_id);
CREATE INDEX IF NOT EXISTS idx_quote_items_quote ON quote_items(quote_id);
CREATE INDEX IF NOT EXISTS idx_order_items_project ON order_items(project_id);
CREATE INDEX IF NOT EXISTS idx_stages_project ON order_stages(project_id);
CREATE INDEX IF NOT EXISTS idx_measurements_project ON measurements(project_id);
CREATE INDEX IF NOT EXISTS idx_fabrics_project ON fabrics(project_id);
CREATE INDEX IF NOT EXISTS idx_payments_project ON payments(project_id);
CREATE INDEX IF NOT EXISTS idx_deliveries_project ON deliveries(project_id);
CREATE INDEX IF NOT EXISTS idx_comments_project ON comments(project_id, created_at);
CREATE INDEX IF NOT EXISTS idx_files_project ON files(project_id);

-- ---------------------------------------------------------------- v2 flow (additive migrations)
-- Roles: customer service + finance/accounts.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'users_role_check'
                  AND pg_get_constraintdef(oid) LIKE '%finance%') THEN
    ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
    ALTER TABLE users ADD CONSTRAINT users_role_check
      CHECK (role IN ('admin','sales','service','finance','production','client'));
  END IF;
END $$;

-- Fabric library: several catalogs, each with coded fabrics.
CREATE TABLE IF NOT EXISTS fabric_catalogs (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  supplier TEXT,
  notes TEXT,
  active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS catalog_fabrics (
  id SERIAL PRIMARY KEY,
  catalog_id INT NOT NULL REFERENCES fabric_catalogs(id) ON DELETE CASCADE,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  composition TEXT,
  colors TEXT,
  image_key TEXT,
  cost NUMERIC(12,2),
  notes TEXT,
  active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE users ADD COLUMN IF NOT EXISTS contact_id INT REFERENCES contacts(id) ON DELETE SET NULL;

-- Order phase (commercial lifecycle). Rows from the old flow are already in production.
ALTER TABLE projects ADD COLUMN IF NOT EXISTS phase TEXT NOT NULL DEFAULT 'production';
ALTER TABLE projects ADD COLUMN IF NOT EXISTS contact_id INT REFERENCES contacts(id) ON DELETE SET NULL;
ALTER TABLE projects ADD COLUMN IF NOT EXISTS created_by INT REFERENCES users(id) ON DELETE SET NULL;

ALTER TABLE order_items ADD COLUMN IF NOT EXISTS catalog_fabric_id INT REFERENCES catalog_fabrics(id) ON DELETE SET NULL;
ALTER TABLE order_items ADD COLUMN IF NOT EXISTS fabric_code TEXT;
ALTER TABLE order_items ADD COLUMN IF NOT EXISTS notes TEXT;

ALTER TABLE payments ADD COLUMN IF NOT EXISTS file_id INT REFERENCES files(id) ON DELETE SET NULL;

-- Deliveries: production marks a batch ready (with QC confirmation); the receipt signature hands it over.
ALTER TABLE deliveries ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'delivered';
ALTER TABLE deliveries ADD COLUMN IF NOT EXISTS all_ready BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE deliveries ADD COLUMN IF NOT EXISTS qc_by INT REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE deliveries ADD COLUMN IF NOT EXISTS qc_at TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS delivery_items (
  id SERIAL PRIMARY KEY,
  delivery_id INT NOT NULL REFERENCES deliveries(id) ON DELETE CASCADE,
  order_item_id INT REFERENCES order_items(id) ON DELETE SET NULL,
  item TEXT NOT NULL,
  qty INT NOT NULL
);

ALTER TABLE comments ADD COLUMN IF NOT EXISTS author_name TEXT;

-- Returns (fix measurements / workmanship), routed to a responsible person.
CREATE TABLE IF NOT EXISTS returns (
  id SERIAL PRIMARY KEY,
  project_id INT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  reason TEXT NOT NULL DEFAULT 'other',
  description TEXT NOT NULL,
  items JSONB NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'open',
  assigned_to INT REFERENCES users(id) ON DELETE SET NULL,
  action_taken TEXT,
  due_date DATE,
  resolved_at TIMESTAMPTZ,
  created_by INT REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE files ADD COLUMN IF NOT EXISTS return_id INT REFERENCES returns(id) ON DELETE CASCADE;

-- Documents the customer signs through the project link: brief, quote, design, measurements, invoice, receipt.
CREATE TABLE IF NOT EXISTS documents (
  id SERIAL PRIMARY KEY,
  project_id INT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  version INT NOT NULL DEFAULT 1,
  file_id INT REFERENCES files(id) ON DELETE SET NULL,
  delivery_id INT REFERENCES deliveries(id) ON DELETE CASCADE,
  reference TEXT,
  subtotal NUMERIC(14,2),
  vat_rate NUMERIC(5,2),
  total NUMERIC(14,2),
  deposit_percent NUMERIC(5,2),
  snapshot JSONB,
  terms JSONB,
  note TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  signer_name TEXT,
  signature TEXT,
  signed_at TIMESTAMPTZ,
  signed_via TEXT,
  signer_ip TEXT,
  signer_ua TEXT,
  client_note TEXT,
  responded_at TIMESTAMPTZ,
  created_by INT REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS project_contacts (
  project_id INT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  contact_id INT NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  PRIMARY KEY (project_id, contact_id)
);

CREATE TABLE IF NOT EXISTS notifications (
  id SERIAL PRIMARY KEY,
  user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  project_id INT REFERENCES projects(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  data JSONB NOT NULL DEFAULT '{}',
  read_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Every order has its customer link.
UPDATE projects SET share_token = md5(random()::text || id::text || clock_timestamp()::text) WHERE share_token IS NULL;

-- Customer order emails: per-contact one-click opt-out.
ALTER TABLE contacts ADD COLUMN IF NOT EXISTS email_optout BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE contacts ADD COLUMN IF NOT EXISTS unsub_token TEXT UNIQUE DEFAULT md5(random()::text || clock_timestamp()::text);

-- Per-user permissions (NULL = the role's defaults).
ALTER TABLE users ADD COLUMN IF NOT EXISTS permissions TEXT[];

-- Meetings and measurement visits booked by customers or staff.
CREATE TABLE IF NOT EXISTS meetings (
  id SERIAL PRIMARY KEY,
  company_id INT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  project_id INT REFERENCES projects(id) ON DELETE SET NULL,
  kind TEXT NOT NULL CHECK (kind IN ('office','online','measure')),
  starts_at TIMESTAMPTZ NOT NULL,
  minutes INT NOT NULL DEFAULT 60,
  status TEXT NOT NULL DEFAULT 'requested' CHECK (status IN ('requested','confirmed','done','cancelled')),
  location TEXT,
  contact_name TEXT,
  contact_phone TEXT,
  people INT,
  notes TEXT,
  staff_note TEXT,
  cancel_reason TEXT,
  via TEXT NOT NULL DEFAULT 'staff' CHECK (via IN ('staff','link','portal')),
  assigned_to INT REFERENCES users(id) ON DELETE SET NULL,
  booked_by INT REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_meetings_time ON meetings(starts_at) WHERE status <> 'cancelled';
CREATE INDEX IF NOT EXISTS idx_meetings_company ON meetings(company_id, starts_at DESC);
CREATE INDEX IF NOT EXISTS idx_meetings_project ON meetings(project_id);

CREATE INDEX IF NOT EXISTS idx_documents_project ON documents(project_id, kind);
CREATE INDEX IF NOT EXISTS idx_delivery_items ON delivery_items(delivery_id);
CREATE INDEX IF NOT EXISTS idx_returns_project ON returns(project_id);
CREATE INDEX IF NOT EXISTS idx_returns_assignee ON returns(assigned_to, status);
CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_catalog_fabrics ON catalog_fabrics(catalog_id);
`;

// Runs fn(client) inside a transaction on a dedicated connection.
export async function tx(fn) {
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const res = await fn({
      q: async (t, p = []) => (await client.query(t, p)).rows,
      one: async (t, p = []) => (await client.query(t, p)).rows[0] || null,
    });
    await client.query('COMMIT');
    return res;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

export async function ensureSchema() {
  if (!schemaReady) {
    schemaReady = getPool().query(SCHEMA).catch((err) => {
      schemaReady = null;
      throw err;
    });
  }
  return schemaReady;
}
