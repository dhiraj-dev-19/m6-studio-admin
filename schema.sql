-- M6 admin: version 1 baseline for a new, empty PostgreSQL database.

CREATE TABLE admins (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  email text NOT NULL CHECK (email = lower(trim(email)) AND email <> '') UNIQUE,
  display_name text NOT NULL,
  password_hash text NOT NULL,
  enabled boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE sessions (
  token_digest bytea PRIMARY KEY,
  admin_id bigint NOT NULL REFERENCES admins ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL CHECK (expires_at > created_at)
);
CREATE INDEX sessions_admin ON sessions(admin_id);
CREATE INDEX sessions_expiry ON sessions(expires_at);

CREATE TABLE gym_settings (
  id integer PRIMARY KEY DEFAULT 1 CHECK (id=1),
  name text NOT NULL, owner_name text NOT NULL, address text NOT NULL,
  phone text NOT NULL, email text NOT NULL, instagram text NOT NULL,
  morning text NOT NULL, evening text NOT NULL,
  timezone text NOT NULL DEFAULT 'Asia/Kolkata',
  reminders_enabled boolean NOT NULL DEFAULT false,
  reminder_text text NOT NULL
);
INSERT INTO gym_settings(name,owner_name,address,phone,email,instagram,morning,evening,reminder_text)
VALUES ('M6 The Power Studio','Siddhi Jadhav',
'Swami Maternity Hospital, DIC Road, Anand Nagar, Datta Nagar, Dharashiv, Maharashtra 413501, India',
'+917219630103','m6.thepowerstudio@gmail.com','@m6_thepowerstudio','6 AM – 10 AM','5 PM – 9 PM',
'Hi {name}, your M6 The Power Studio membership expires on {date}. Call +91 72196 30103 to renew.');

CREATE DOMAIN inr AS numeric(12,2) CHECK (VALUE >= 0 AND VALUE < 'Infinity'::numeric);
CREATE TABLE plans (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name text NOT NULL UNIQUE, duration_months integer NOT NULL CHECK (duration_months IN (1,3,6,12)),
  trainer boolean NOT NULL DEFAULT false, price inr NOT NULL, renewal_price inr NOT NULL,
  joining_fee inr NOT NULL DEFAULT 0, discount inr NOT NULL DEFAULT 0,
  description text NOT NULL DEFAULT '', benefits text NOT NULL DEFAULT '',
  active boolean NOT NULL DEFAULT true,
  CHECK (discount <= least(price + joining_fee, renewal_price))
);
INSERT INTO plans(name,duration_months,trainer,price,renewal_price) VALUES
('Monthly',1,false,1499,1499),('Quarterly',3,false,3499,3499),
('Half-yearly',6,false,6999,6999),('Annual',12,false,13999,13999),
('With Trainer',1,true,4000,4000);
CREATE TABLE offers (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name text NOT NULL, claim_limit integer CHECK (claim_limit>0),
  active boolean NOT NULL DEFAULT false
);
INSERT INTO offers(name,claim_limit) VALUES
('Buy 1 Get 1 – ₹13,999',30),('First 30 members only',30),
('1 month of free personal training with annual membership',NULL);
CREATE TABLE members (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  full_name text NOT NULL CHECK (trim(full_name)<>''),
  phone text NOT NULL CHECK (phone ~ '^[+][1-9][0-9]{9,14}$'),
  whatsapp text CHECK (whatsapp ~ '^[+][1-9][0-9]{9,14}$'),
  consent_at timestamptz, address text NOT NULL,
  age smallint NOT NULL CHECK (age BETWEEN 1 AND 120),
  joined_on date NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (consent_at IS NULL OR whatsapp IS NOT NULL)
);
CREATE INDEX members_phone ON members(phone);
CREATE TABLE member_plan_assignments (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  member_id bigint NOT NULL REFERENCES members,
  plan_id bigint NOT NULL REFERENCES plans, plan_name text NOT NULL,
  starts_on date NOT NULL, expires_on date NOT NULL, cancelled_on date,
  created_by bigint NOT NULL REFERENCES admins,
  CHECK (expires_on>=starts_on), UNIQUE(member_id,starts_on)
);
CREATE INDEX expiring ON member_plan_assignments(expires_on) WHERE cancelled_on IS NULL;
CREATE TABLE offer_claims (
  assignment_id bigint REFERENCES member_plan_assignments,
  offer_id bigint REFERENCES offers,
  PRIMARY KEY(assignment_id,offer_id)
);
CREATE TABLE invoices (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  assignment_id bigint NOT NULL UNIQUE REFERENCES member_plan_assignments,
  price inr NOT NULL, joining_fee inr NOT NULL DEFAULT 0, discount inr NOT NULL DEFAULT 0,
  total numeric(13,2) GENERATED ALWAYS AS (price+joining_fee-discount) STORED,
  due_on date NOT NULL, voided_at timestamptz,
  CHECK (discount<=price+joining_fee)
);
CREATE TABLE payments (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  invoice_id bigint NOT NULL REFERENCES invoices,
  kind text NOT NULL CHECK (kind IN ('payment','refund')),
  amount inr NOT NULL CHECK(amount>0), paid_on date NOT NULL,
  method text NOT NULL CHECK(method IN ('UPI','Cash','Bank transfer','Debit card','Credit card')),
  reference text, notes text, request_id uuid NOT NULL UNIQUE,
  recorded_by bigint NOT NULL REFERENCES admins,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX payment_history ON payments(invoice_id,paid_on);
CREATE INDEX collections ON payments(paid_on);
CREATE TABLE notifications (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  assignment_id bigint NOT NULL REFERENCES member_plan_assignments,
  expiry_snapshot date NOT NULL, days_before integer NOT NULL CHECK(days_before IN (7,3,1)),
  scheduled_on date GENERATED ALWAYS AS (expiry_snapshot-days_before) STORED,
  status text NOT NULL DEFAULT 'Scheduled' CHECK(status IN ('Scheduled','Sent','Delivered','Failed','Skipped')),
  provider_id text UNIQUE, attempts integer NOT NULL DEFAULT 0, last_error text, delivered_at timestamptz,
  UNIQUE(assignment_id,expiry_snapshot,days_before)
);
CREATE INDEX reminders_due ON notifications(scheduled_on,status);
CREATE TABLE audit_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  admin_id bigint REFERENCES admins, action text NOT NULL, entity text NOT NULL,
  entity_id bigint, occurred_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE gym_settings ADD COLUMN revision integer NOT NULL DEFAULT 0;
ALTER TABLE offers ADD COLUMN claimed integer NOT NULL DEFAULT 0 CHECK (claimed>=0 AND claimed<=claim_limit);
CREATE TABLE requests(id uuid PRIMARY KEY, fingerprint text NOT NULL, result jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
CREATE UNIQUE INDEX single_admin ON admins ((true));
