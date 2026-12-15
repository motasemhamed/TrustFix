-- TrustFix core schema (14 tables). Money is bigint stroops (1 Pi = 10,000,000).
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pi_uid text NOT NULL UNIQUE,
  username text NOT NULL,
  role text NOT NULL DEFAULT 'customer' CHECK (role IN ('customer','technician','admin')),
  permissions text[] NOT NULL DEFAULT '{}',
  is_owner_admin boolean NOT NULL DEFAULT false,
  token_version integer NOT NULL DEFAULT 1,
  full_name text, phone text, country text, city text,
  language text NOT NULL DEFAULT 'ar',
  wallet_address text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  last_login_at timestamptz
);

CREATE TABLE IF NOT EXISTS trades (
  slug text PRIMARY KEY,
  name_en text NOT NULL, name_ar text NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  launch_order integer NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS technicians (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL UNIQUE REFERENCES users(id),
  trade text NOT NULL REFERENCES trades(slug),
  country text NOT NULL, city text NOT NULL,
  rate_stroops_per_hour bigint NOT NULL CHECK (rate_stroops_per_hour > 0),
  years_experience integer NOT NULL DEFAULT 0 CHECK (years_experience >= 0),
  bio text NOT NULL DEFAULT '',
  verification_status text NOT NULL DEFAULT 'pending'
    CHECK (verification_status IN ('pending','verified','rejected','suspended')),
  is_active boolean NOT NULL DEFAULT true,
  verification_reason text,
  verified_at timestamptz, verified_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS bookings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id uuid NOT NULL REFERENCES users(id),
  technician_id uuid NOT NULL REFERENCES technicians(id),
  technician_user_id uuid NOT NULL REFERENCES users(id),
  trade text NOT NULL, country text NOT NULL, city text NOT NULL,
  scheduled_at timestamptz NOT NULL,
  hours numeric(6,2) NOT NULL CHECK (hours > 0),
  rate_stroops_per_hour bigint NOT NULL,
  total_stroops bigint NOT NULL CHECK (total_stroops > 0),
  platform_fee_stroops bigint NOT NULL DEFAULT 0,
  refund_stroops bigint NOT NULL DEFAULT 0,
  description text NOT NULL DEFAULT '',
  address text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'requested' CHECK (status IN
    ('requested','accepted','paid_held','work_done','release_pending','released',
     'cancelled','expired','declined','refund_pending','refunded','partially_refunded','disputed')),
  prev_status text,
  settlement_type text CHECK (settlement_type IN ('release','full_refund','partial_refund','cancel_refund')),
  network text NOT NULL CHECK (network IN ('testnet','mainnet')),
  accepted_at timestamptz, work_done_at timestamptz, confirmed_at timestamptz,
  released_at timestamptz, cancelled_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS bookings_customer_idx ON bookings(customer_id, created_at DESC);
CREATE INDEX IF NOT EXISTS bookings_tech_idx ON bookings(technician_user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS bookings_status_idx ON bookings(status, created_at);

CREATE TABLE IF NOT EXISTS payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id uuid NOT NULL REFERENCES bookings(id),
  payer_user_id uuid NOT NULL REFERENCES users(id),
  pi_payment_id text UNIQUE,
  txid text,
  amount_stroops bigint NOT NULL CHECK (amount_stroops > 0),
  status text NOT NULL DEFAULT 'created'
    CHECK (status IN ('created','approved','completed','cancelled','failed')),
  idempotency_key text UNIQUE,
  network text NOT NULL CHECK (network IN ('testnet','mainnet')),
  raw jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz
);
CREATE INDEX IF NOT EXISTS payments_booking_idx ON payments(booking_id);

CREATE TABLE IF NOT EXISTS payouts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id uuid NOT NULL REFERENCES bookings(id),
  payment_id uuid REFERENCES payments(id),
  recipient_user_id uuid NOT NULL REFERENCES users(id),
  kind text NOT NULL CHECK (kind IN ('technician_release','customer_refund','customer_partial_refund')),
  amount_stroops bigint NOT NULL CHECK (amount_stroops > 0),
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','blocked','processing','completed','failed','frozen','cancelled')),
  idempotency_key text NOT NULL UNIQUE,
  pi_payment_id text UNIQUE,
  txid text,
  attempts integer NOT NULL DEFAULT 0,
  last_error text, blocked_reason text,
  network text NOT NULL CHECK (network IN ('testnet','mainnet')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz
);
CREATE INDEX IF NOT EXISTS payouts_booking_idx ON payouts(booking_id);
CREATE INDEX IF NOT EXISTS payouts_status_idx ON payouts(status, created_at);

CREATE TABLE IF NOT EXISTS escrow_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id uuid NOT NULL REFERENCES bookings(id),
  event_type text NOT NULL,
  amount_stroops bigint NOT NULL DEFAULT 0,
  actor_user_id uuid REFERENCES users(id),
  actor_role text NOT NULL DEFAULT 'system',
  network text NOT NULL,
  details jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS booking_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id uuid NOT NULL REFERENCES bookings(id),
  event_type text NOT NULL,
  actor_user_id uuid REFERENCES users(id),
  details jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS disputes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id uuid NOT NULL REFERENCES bookings(id),
  opened_by uuid NOT NULL REFERENCES users(id),
  reason text NOT NULL,
  evidence jsonb NOT NULL DEFAULT '[]',
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','decided','closed')),
  funds_frozen boolean NOT NULL DEFAULT true,
  decision text CHECK (decision IN ('release','full_refund','partial_refund')),
  refund_stroops bigint,
  decision_reason text,
  decided_by uuid REFERENCES users(id),
  decided_at timestamptz,
  ai_recommendation jsonb,
  ai_requested_at timestamptz,
  evidence_purged_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS disputes_booking_idx ON disputes(booking_id, status);

CREATE TABLE IF NOT EXISTS ratings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id uuid NOT NULL REFERENCES bookings(id),
  rater_user_id uuid NOT NULL REFERENCES users(id),
  ratee_user_id uuid NOT NULL REFERENCES users(id),
  rater_role text NOT NULL CHECK (rater_role IN ('customer','technician')),
  stars integer NOT NULL CHECK (stars BETWEEN 1 AND 5),
  comment text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (booking_id, rater_user_id)
);

CREATE TABLE IF NOT EXISTS verifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id),
  technician_id uuid REFERENCES technicians(id),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','verified','rejected','suspended')),
  documents jsonb NOT NULL DEFAULT '{}',
  consent boolean NOT NULL DEFAULT false,
  storage_state text NOT NULL DEFAULT 'references_only_not_configured',
  decided_by uuid REFERENCES users(id),
  decided_at timestamptz, decision_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS system_settings (
  key text PRIMARY KEY,
  value jsonb NOT NULL,
  updated_by uuid REFERENCES users(id),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS audit_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_user_id uuid REFERENCES users(id),
  action text NOT NULL,
  target_type text, target_id text,
  details jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS audit_actor_idx ON audit_events(actor_user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS purge_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  category text NOT NULL,
  rows_purged integer NOT NULL DEFAULT 0,
  details jsonb NOT NULL DEFAULT '{}',
  run_at timestamptz NOT NULL DEFAULT now()
);

-- Append-only guard for event/audit tables.
CREATE OR REPLACE FUNCTION tf_append_only() RETURNS trigger AS $$
BEGIN RAISE EXCEPTION 'append-only table: %', TG_TABLE_NAME; END;
$$ LANGUAGE plpgsql;
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['escrow_events','booking_events','audit_events'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON %I', t || '_append_only', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION tf_append_only()',
                   t || '_append_only', t);
  END LOOP;
END $$;

INSERT INTO trades (slug, name_en, name_ar, launch_order) VALUES
  ('ac','Air Conditioning','تكييف',1),
  ('plumbing','Plumbing','سباكة',2),
  ('electricity','Electricity','كهرباء',3),
  ('carpentry','Carpentry','نجارة',4)
ON CONFLICT (slug) DO NOTHING;

INSERT INTO system_settings (key, value) VALUES
  ('commission_bps','1000'), ('guarantee_days','14'),
  ('accept_window_hours','24'), ('auto_release_hours','72'),
  ('platform_name','"TrustFix"'), ('slogan','"Broken Today, Fixed Today."'),
  ('primary_color','"#0F766E"'), ('accent_color','"#F59E0B"'),
  ('permissions','["orders","technicians","payments","disputes","staff","reports","settings"]'),
  ('roles','{"customer":[],"technician":[],"admin":["orders","technicians","payments","disputes","staff","reports","settings"],"owner_admin":["*"]}')
ON CONFLICT (key) DO NOTHING;
