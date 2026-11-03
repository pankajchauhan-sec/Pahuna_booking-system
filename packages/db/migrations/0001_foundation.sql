-- 0001 Foundation: properties (tenants), people, sessions, tamper-evident audit log, outbox, offline licence keys.
-- Every tenant table has row-level security. The API connects as `pahuna_app`, which cannot bypass RLS; each request
-- runs in a transaction with  SELECT set_config('app.property_id', <id>, true).

CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS citext;

DO $$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'pahuna_app') THEN
    CREATE ROLE pahuna_app LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE; -- password is set by ops, never in a migration
  END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'pahuna_resolver') THEN
    CREATE ROLE pahuna_resolver NOLOGIN BYPASSRLS; -- owns only the tenant-lookup function below
  END IF;
END $$;

CREATE OR REPLACE FUNCTION current_property_id() RETURNS uuid LANGUAGE sql STABLE AS
$$ SELECT nullif(current_setting('app.property_id', true), '')::uuid $$;

-- ---------------------------------------------------------------- property (one row per client property)
CREATE TABLE property (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug           text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9]([a-z0-9-]{1,28}[a-z0-9])$' AND slug NOT LIKE '%--%'),
  name           text NOT NULL CHECK (length(name) BETWEEN 2 AND 80),
  legal_name     text NOT NULL,
  address        text NOT NULL DEFAULT '',
  city           text NOT NULL DEFAULT '',
  gstin          text CHECK (gstin IS NULL OR gstin ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$'),
  regime         text NOT NULL CHECK (regime IN ('regular', 'composition', 'unregistered')),
  state_code     char(2) NOT NULL DEFAULT '05',
  invoice_prefix text NOT NULL CHECK (invoice_prefix ~ '^[A-Z]{1,5}$'),
  plan           text NOT NULL CHECK (plan IN ('rooms', 'rest', 'both')),
  status         text NOT NULL CHECK (status IN ('trial', 'active', 'suspended')),
  trial_ends_at  timestamptz,
  valid_until    timestamptz,
  mode           text NOT NULL DEFAULT 'cloud' CHECK (mode IN ('cloud', 'local')),
  logo_url       text,
  created_at     timestamptz NOT NULL DEFAULT now(),
  CHECK (regime = 'unregistered' OR gstin IS NOT NULL),
  CHECK (status <> 'trial' OR trial_ends_at IS NOT NULL)
);

-- ---------------------------------------------------------------- people (owner + staff), managed by the owner
CREATE TABLE app_user (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  property_id    uuid NOT NULL REFERENCES property(id),
  name           text NOT NULL CHECK (length(name) BETWEEN 2 AND 60),
  mobile         text CHECK (mobile ~ '^[6-9][0-9]{9}$'),
  email          citext CHECK (email IS NULL OR email ~ '^[^@\s]+@[^@\s]+\.[a-z]{2,}$'),
  role           text NOT NULL CHECK (role IN ('owner', 'manager', 'frontdesk', 'captain', 'kitchen', 'hksup', 'housekeeper')),
  status         text NOT NULL DEFAULT 'invited' CHECK (status IN ('invited', 'active', 'removed')),
  password_hash  text,
  pin_hash       text,
  failed_logins  int NOT NULL DEFAULT 0,
  locked_until   timestamptz,
  removed_at     timestamptz,
  removed_by     uuid REFERENCES app_user(id),
  removed_reason text CHECK (removed_reason IS NULL OR removed_reason IN ('left', 'role_change', 'other')),
  created_at     timestamptz NOT NULL DEFAULT now(),
  CHECK (mobile IS NOT NULL OR email IS NOT NULL),
  CHECK (status <> 'active' OR password_hash IS NOT NULL),
  CHECK ((status = 'removed') = (removed_at IS NOT NULL))
);
-- A number/email can be reused only after the old account is removed.
CREATE UNIQUE INDEX app_user_mobile_uq ON app_user (property_id, mobile) WHERE status <> 'removed';
CREATE UNIQUE INDEX app_user_email_uq  ON app_user (property_id, email)  WHERE status <> 'removed';
CREATE UNIQUE INDEX app_user_one_owner ON app_user (property_id) WHERE role = 'owner' AND status <> 'removed';

-- ---------------------------------------------------------------- sessions (server-side, revocable at once)
CREATE TABLE session (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  property_id  uuid NOT NULL REFERENCES property(id),
  user_id      uuid NOT NULL REFERENCES app_user(id),
  token_hash   bytea NOT NULL UNIQUE,  -- sha256 of the cookie token; the token itself is never stored
  user_agent   text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  expires_at   timestamptz NOT NULL,
  revoked_at   timestamptz
);
CREATE INDEX session_user_idx ON session (user_id) WHERE revoked_at IS NULL;

-- ---------------------------------------------------------------- audit log: append-only, hash-chained per property
CREATE TABLE audit_event (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  property_id uuid NOT NULL REFERENCES property(id),
  at          timestamptz NOT NULL DEFAULT clock_timestamp(),
  actor_id    uuid,
  actor_label text NOT NULL,
  action      text NOT NULL,
  entity      text,
  entity_id   text,
  data        jsonb NOT NULL DEFAULT '{}',
  prev_hash   bytea,
  hash        bytea NOT NULL
);
CREATE INDEX audit_event_prop_idx ON audit_event (property_id, id);

CREATE OR REPLACE FUNCTION audit_payload(e audit_event) RETURNS bytea LANGUAGE sql IMMUTABLE AS $$
  SELECT convert_to(concat_ws('|', e.property_id::text, to_char(e.at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US'),
    coalesce(e.actor_id::text, ''), e.actor_label, e.action, coalesce(e.entity, ''), coalesce(e.entity_id, ''), e.data::text), 'UTF8')
$$;

CREATE OR REPLACE FUNCTION audit_chain() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(NEW.property_id::text, 42)); -- one writer per property chain
  SELECT hash INTO NEW.prev_hash FROM audit_event WHERE property_id = NEW.property_id ORDER BY id DESC LIMIT 1;
  NEW.hash := digest(coalesce(NEW.prev_hash, '\x'::bytea) || audit_payload(NEW), 'sha256');
  RETURN NEW;
END $$;
CREATE TRIGGER audit_chain BEFORE INSERT ON audit_event FOR EACH ROW EXECUTE FUNCTION audit_chain();

CREATE OR REPLACE FUNCTION audit_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'audit_event is append-only' USING ERRCODE = 'insufficient_privilege'; END $$;
CREATE TRIGGER audit_no_change BEFORE UPDATE OR DELETE ON audit_event FOR EACH ROW EXECUTE FUNCTION audit_append_only();

-- Returns the id of the first broken link for a property, or NULL if the chain is intact. Run nightly.
CREATE OR REPLACE FUNCTION verify_audit_chain(p uuid) RETURNS bigint LANGUAGE plpgsql STABLE AS $$
DECLARE e audit_event; prev bytea := NULL;
BEGIN
  FOR e IN SELECT * FROM audit_event WHERE property_id = p ORDER BY id LOOP
    IF e.prev_hash IS DISTINCT FROM prev OR e.hash <> digest(coalesce(prev, '\x'::bytea) || audit_payload(e), 'sha256') THEN
      RETURN e.id;
    END IF;
    prev := e.hash;
  END LOOP;
  RETURN NULL;
END $$;

-- ---------------------------------------------------------------- outbox: every committed change → realtime, sync, push, WhatsApp
CREATE TABLE outbox_event (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  property_id  uuid NOT NULL REFERENCES property(id),
  topic        text NOT NULL,
  payload      jsonb NOT NULL,
  deliver_at   timestamptz NOT NULL DEFAULT now(),  -- future for scheduled pushes ("after checkout")
  created_at   timestamptz NOT NULL DEFAULT now(),
  published_at timestamptz
);
CREATE INDEX outbox_pending_idx ON outbox_event (deliver_at) WHERE published_at IS NULL;

-- ---------------------------------------------------------------- offline edition activation keys (hash only)
CREATE TABLE licence_key (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  property_id  uuid NOT NULL REFERENCES property(id),
  key_hash     bytea NOT NULL UNIQUE,
  device       text,
  activated_at timestamptz,
  revoked_at   timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX licence_one_live_key ON licence_key (property_id) WHERE revoked_at IS NULL;

-- ---------------------------------------------------------------- row-level security
ALTER TABLE property ENABLE ROW LEVEL SECURITY;      ALTER TABLE property FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON property USING (id = current_property_id());
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['app_user', 'session', 'audit_event', 'outbox_event', 'licence_key'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant ON %I USING (property_id = current_property_id()) WITH CHECK (property_id = current_property_id())', t);
  END LOOP;
END $$;

-- Tenant lookup from the web address, before any tenant context exists. Returns public facts only.
CREATE OR REPLACE FUNCTION resolve_property(p_slug text)
RETURNS TABLE (id uuid, slug text, name text, city text, logo_url text, plan text, status text, trial_ends_at timestamptz, valid_until timestamptz, mode text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS
$$ SELECT id, slug, name, city, logo_url, plan, status, trial_ends_at, valid_until, mode FROM property WHERE slug = lower(p_slug) $$;
GRANT SELECT ON property TO pahuna_resolver;
ALTER FUNCTION resolve_property(text) OWNER TO pahuna_resolver;
REVOKE ALL ON FUNCTION resolve_property(text) FROM PUBLIC;

-- ---------------------------------------------------------------- what the app role may do (no DELETE anywhere)
GRANT USAGE ON SCHEMA public TO pahuna_app;
GRANT EXECUTE ON FUNCTION resolve_property(text), current_property_id(), verify_audit_chain(uuid) TO pahuna_app;
GRANT SELECT ON property TO pahuna_app;                         -- identity is changed only by Cynatech (platform role)
GRANT SELECT, INSERT, UPDATE ON app_user TO pahuna_app;
GRANT SELECT, INSERT, UPDATE ON session TO pahuna_app;
GRANT SELECT, INSERT ON audit_event TO pahuna_app;
GRANT SELECT, INSERT, UPDATE (published_at) ON outbox_event TO pahuna_app;
GRANT SELECT ON licence_key TO pahuna_app;
