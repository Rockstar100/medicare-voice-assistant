-- MediCare scheduling schema. Appointments use a database trigger so
-- overlapping ranges cannot be committed, including from a second server.

CREATE TABLE IF NOT EXISTS sessions (
  id uuid PRIMARY KEY,
  created_at timestamptz NOT NULL,
  last_seen_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  ended_at timestamptz,
  language text NOT NULL DEFAULT 'en',
  introduced boolean NOT NULL DEFAULT false,
  language_note_sent boolean NOT NULL DEFAULT false,
  last_topic text,
  turn_count integer NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS transcripts (
  id bigserial PRIMARY KEY,
  session_id uuid NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('user', 'assistant')),
  content text NOT NULL,
  created_at timestamptz NOT NULL
);

CREATE TABLE IF NOT EXISTS booking_drafts (
  session_id uuid PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
  state jsonb NOT NULL,
  updated_at timestamptz NOT NULL
);

CREATE TABLE IF NOT EXISTS doctors (
  id text PRIMARY KEY,
  name text NOT NULL,
  specialty text NOT NULL
);

CREATE TABLE IF NOT EXISTS doctor_hours (
  doctor_id text NOT NULL REFERENCES doctors(id),
  weekday integer NOT NULL CHECK (weekday BETWEEN 0 AND 6),
  open_time text NOT NULL,
  close_time text NOT NULL,
  PRIMARY KEY (doctor_id, weekday, open_time)
);

CREATE TABLE IF NOT EXISTS doctor_locks (
  doctor_id text PRIMARY KEY REFERENCES doctors(id)
);

CREATE TABLE IF NOT EXISTS clinic_breaks (
  id serial PRIMARY KEY,
  doctor_id text REFERENCES doctors(id),
  weekday integer CHECK (weekday BETWEEN 0 AND 6),
  start_time text NOT NULL,
  end_time text NOT NULL
);

CREATE TABLE IF NOT EXISTS clinic_closures (
  date date PRIMARY KEY,
  reason text NOT NULL
);

CREATE TABLE IF NOT EXISTS proposals (
  id uuid PRIMARY KEY,
  session_id uuid NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  revision integer NOT NULL,
  draft_revision integer NOT NULL,
  doctor_id text NOT NULL REFERENCES doctors(id),
  visit_type text,
  duration_minutes integer NOT NULL,
  local_date date NOT NULL,
  local_time text NOT NULL,
  patient_name text,
  phase text NOT NULL CHECK (phase IN ('offer', 'ready')),
  status text NOT NULL CHECK (status IN ('open', 'superseded', 'booked', 'expired')),
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL
);

CREATE INDEX IF NOT EXISTS proposals_session_open ON proposals (session_id) WHERE status = 'open';

CREATE TABLE IF NOT EXISTS appointments (
  id text PRIMARY KEY,
  session_id uuid NOT NULL REFERENCES sessions(id),
  proposal_id uuid NOT NULL UNIQUE REFERENCES proposals(id),
  doctor_id text NOT NULL REFERENCES doctors(id),
  patient_name text NOT NULL,
  phone text,
  visit_type text NOT NULL,
  reason text,
  local_date date NOT NULL,
  local_time text NOT NULL,
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  status text NOT NULL CHECK (status IN ('booked', 'cancelled')),
  idempotency_key text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL,
  CHECK (ends_at > starts_at)
);

CREATE INDEX IF NOT EXISTS appointments_doctor_active ON appointments (doctor_id, starts_at, ends_at)
  WHERE status = 'booked';

CREATE OR REPLACE FUNCTION prevent_appointment_overlap()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.status = 'booked' AND EXISTS (
    SELECT 1
    FROM appointments AS existing
    WHERE existing.doctor_id = NEW.doctor_id
      AND existing.status = 'booked'
      AND existing.id <> NEW.id
      AND existing.starts_at < NEW.ends_at
      AND existing.ends_at > NEW.starts_at
  ) THEN
    RAISE EXCEPTION 'appointment_overlap' USING ERRCODE = '23P01';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS appointments_no_overlap ON appointments;
CREATE TRIGGER appointments_no_overlap
  BEFORE INSERT OR UPDATE ON appointments
  FOR EACH ROW
  EXECUTE FUNCTION prevent_appointment_overlap();

CREATE TABLE IF NOT EXISTS idempotency_keys (
  key text PRIMARY KEY,
  session_id uuid NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  response jsonb NOT NULL,
  created_at timestamptz NOT NULL
);

CREATE TABLE IF NOT EXISTS handoff_tasks (
  id uuid PRIMARY KEY,
  session_id uuid NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  reason text NOT NULL,
  summary text NOT NULL,
  status text NOT NULL CHECK (status IN ('open', 'closed')),
  created_at timestamptz NOT NULL
);

CREATE TABLE IF NOT EXISTS waitlist_requests (
  id uuid PRIMARY KEY,
  session_id uuid NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  patient_name text,
  phone text,
  note text NOT NULL,
  status text NOT NULL CHECK (status IN ('open', 'closed')),
  created_at timestamptz NOT NULL
);

CREATE TABLE IF NOT EXISTS contact_preferences (
  session_id uuid PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
  email text,
  phone text,
  channel text CHECK (channel IN ('email', 'sms', 'whatsapp')),
  opted_out boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL
);

CREATE TABLE IF NOT EXISTS notification_jobs (
  id uuid PRIMARY KEY,
  appointment_id text,
  channel text NOT NULL,
  dedupe_key text NOT NULL UNIQUE,
  status text NOT NULL,
  payload jsonb NOT NULL,
  provider_response text,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL
);

CREATE TABLE IF NOT EXISTS knowledge_embeddings (
  chunk_id text NOT NULL,
  embedding_model text NOT NULL,
  dimensions integer NOT NULL,
  embedding jsonb NOT NULL,
  PRIMARY KEY (chunk_id, embedding_model)
);

CREATE TABLE IF NOT EXISTS metrics (
  id bigserial PRIMARY KEY,
  name text NOT NULL,
  value double precision NOT NULL,
  created_at timestamptz NOT NULL
);

CREATE TABLE IF NOT EXISTS siwc_accounts (
  sub text PRIMARY KEY,
  email text,
  scopes text NOT NULL,
  access_token_enc text,
  refresh_token_enc text,
  expires_at timestamptz,
  updated_at timestamptz NOT NULL
);
