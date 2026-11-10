-- 0017 Cynatech console (S9, 2026-11-11): clients, subscriptions, identity, licences, support sessions, enquiries,
-- announcements, console users with roles, and an append-only console audit log.
--
-- The API connects as pahuna_app, which can't see other hotels. Every console action goes through ONE entry point,
-- platform_call(session hash, action, args): it checks the console session in the database itself, checks the
-- person's role for that action (admin / support / sales), runs the action as pahuna_platform (BYPASSRLS), and writes
-- the console audit log in the same transaction. The pc_* functions behind it can't be called by the app role.
-- Activation keys, invite / reset tokens and support tokens arrive as SHA-256 hashes only; they never reach the log.

DO $$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'pahuna_platform') THEN
    CREATE ROLE pahuna_platform NOLOGIN BYPASSRLS;
  END IF;
END $$;

-- ---------------------------------------------------------------- existing tables
ALTER TABLE platform_user ADD COLUMN role text NOT NULL DEFAULT 'admin' CHECK (role IN ('admin', 'support', 'sales'));
ALTER TABLE platform_user ADD COLUMN deactivated_at timestamptz;

ALTER TABLE property ADD COLUMN suspended_reason text CHECK (length(suspended_reason) <= 300);
-- When the plan, status, dates or identity last changed: an offline PC that holds an older licence renews at its next sync.
ALTER TABLE property ADD COLUMN licence_changed_at timestamptz;

ALTER TABLE enquiry DROP CONSTRAINT enquiry_status_check;
ALTER TABLE enquiry ADD CONSTRAINT enquiry_status_check CHECK (status IN ('new', 'called', 'demo', 'won', 'lost'));
ALTER TABLE enquiry ADD COLUMN property_id uuid REFERENCES property(id);   -- the client it became

-- The owner's password reset link (made by Cynatech, sent on WhatsApp): one use, 24 hours.
ALTER TABLE app_user ADD COLUMN reset_token_hash bytea UNIQUE;
ALTER TABLE app_user ADD COLUMN reset_expires_at timestamptz;

-- ---------------------------------------------------------------- console audit log (append-only)
CREATE TABLE console_audit (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  at          timestamptz NOT NULL DEFAULT clock_timestamp(),
  actor_id    uuid REFERENCES platform_user(id),
  actor_label text NOT NULL,
  action      text NOT NULL,
  property_id uuid REFERENCES property(id),
  data        jsonb NOT NULL DEFAULT '{}'
);
CREATE INDEX console_audit_property ON console_audit (property_id, id DESC);
CREATE FUNCTION console_audit_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'console_audit is append-only' USING ERRCODE = 'insufficient_privilege'; END $$;
CREATE TRIGGER console_audit_no_change BEFORE UPDATE OR DELETE ON console_audit FOR EACH ROW EXECUTE FUNCTION console_audit_append_only();

-- ---------------------------------------------------------------- Cynatech-only tables
CREATE TABLE client_note (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  property_id uuid NOT NULL REFERENCES property(id),
  at          timestamptz NOT NULL DEFAULT now(),
  author      text NOT NULL,
  body        text NOT NULL CHECK (length(body) BETWEEN 1 AND 2000)
);
-- Cynatech's own tax invoices stay in Tally (D-75): only the payment is recorded here.
CREATE TABLE subscription_payment (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  property_id  uuid NOT NULL REFERENCES property(id),
  at           timestamptz NOT NULL DEFAULT now(),
  amount_paise bigint NOT NULL CHECK (amount_paise > 0),
  mode         text NOT NULL CHECK (mode IN ('upi', 'bank', 'cash', 'cheque', 'card')),
  reference    text CHECK (length(reference) <= 80),
  period_from  date NOT NULL,
  period_to    date NOT NULL CHECK (period_to >= period_from),
  recorded_by  text NOT NULL,
  note         text CHECK (length(note) <= 300)
);
CREATE TABLE announcement (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  at         timestamptz NOT NULL DEFAULT now(),
  message_en text NOT NULL CHECK (length(message_en) BETWEEN 3 AND 300),
  message_hi text CHECK (length(message_hi) <= 300),
  tone       text NOT NULL DEFAULT 'info' CHECK (tone IN ('info', 'warn')),
  properties uuid[],                                   -- null: every hotel
  ends_at    timestamptz NOT NULL,
  created_by text NOT NULL,
  ended_at   timestamptz
);
-- Demo prices (D-10): placeholders until the owner decides.
CREATE TABLE plan_price (
  plan          text PRIMARY KEY CHECK (plan IN ('rooms', 'rest', 'both')),
  basis         text NOT NULL CHECK (basis IN ('per_room', 'flat')),
  monthly_paise bigint NOT NULL CHECK (monthly_paise BETWEEN 0 AND 100000000),
  yearly_months int NOT NULL DEFAULT 10 CHECK (yearly_months BETWEEN 1 AND 12),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  updated_by    text
);
-- Empty until someone edits a price: pc_prices() fills in the demo defaults. (A row here would also stop an offline
-- PC's backup restoring into a fresh database, which must start with every table empty.)

-- ---------------------------------------------------------------- tables the hotel also sees (its own rows only)
-- A client can't change its identity; it can ask (Admin → Business details). Cynatech answers in the console.
CREATE TABLE identity_request (
  id                bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  property_id       uuid NOT NULL REFERENCES property(id),
  at                timestamptz NOT NULL DEFAULT now(),
  requested_by      uuid REFERENCES app_user(id),
  requested_by_name text NOT NULL,
  changes           jsonb NOT NULL,
  note              text CHECK (length(note) <= 500),
  status            text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'done', 'declined')),
  handled_by        text,
  handled_at        timestamptz,
  reply             text CHECK (length(reply) <= 300)
);
-- "Open as client": a time-limited, audited support session, read-only unless an admin chose otherwise.
CREATE TABLE support_session (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  property_id      uuid NOT NULL REFERENCES property(id),
  platform_user_id uuid NOT NULL REFERENCES platform_user(id),
  agent_name       text NOT NULL,
  reason           text NOT NULL CHECK (length(reason) BETWEEN 5 AND 300),
  token_hash       bytea NOT NULL UNIQUE,              -- the one-time link; the session cookie is made on the hotel's own address
  read_only        boolean NOT NULL DEFAULT true,
  created_at       timestamptz NOT NULL DEFAULT now(),
  expires_at       timestamptz NOT NULL,
  used_at          timestamptz,
  ended_at         timestamptz
);
ALTER TABLE session ADD COLUMN support_id uuid REFERENCES support_session(id);

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['identity_request', 'support_session'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant ON %I USING (property_id = current_property_id()) WITH CHECK (property_id = current_property_id())', t);
  END LOOP;
END $$;
GRANT SELECT, INSERT ON identity_request TO pahuna_app;
GRANT SELECT, UPDATE (used_at) ON support_session TO pahuna_app;
-- console_audit, client_note, subscription_payment, announcement, plan_price: no access for the app role at all.

-- ---------------------------------------------------------------- who may do what (mirrors CONSOLE_ACTIONS in packages/domain)
CREATE FUNCTION pc_roles(p_action text) RETURNS text[] LANGUAGE sql IMMUTABLE AS $$
  SELECT r FROM (VALUES
    ('clients', '{admin,support,sales}'::text[]), ('client', '{admin,support,sales}'), ('add_note', '{admin,support,sales}'),
    ('create_client', '{admin,sales}'),
    ('set_plan', '{admin}'), ('extend_trial', '{admin}'), ('record_payment', '{admin}'), ('suspend', '{admin}'), ('resume', '{admin}'),
    ('edit_identity', '{admin,support}'), ('requests', '{admin,support}'), ('handle_request', '{admin,support}'),
    ('revoke_key', '{admin,support}'), ('move_pc', '{admin,support}'),
    ('owner_reset', '{admin,support}'), ('unlock_user', '{admin,support}'), ('sign_out_all', '{admin,support}'),
    ('open_support', '{admin,support}'), ('end_support', '{admin,support}'),
    ('enquiries', '{admin,sales}'), ('update_enquiry', '{admin,sales}'),
    ('announcements', '{admin,support}'), ('announce', '{admin,support}'), ('end_announcement', '{admin,support}'),
    ('users', '{admin}'), ('add_user', '{admin}'), ('deactivate_user', '{admin}'), ('audit_log', '{admin}'),
    ('prices', '{admin,support,sales}'), ('set_price', '{admin}'), ('ack_alert', '{admin,support}')
  ) v(a, r) WHERE a = p_action
$$;

-- A refusal the API shows as it is: 'code|message'.
CREATE FUNCTION pc_fail(p_code text, p_message text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION '%', p_code || '|' || p_message USING ERRCODE = 'P0001'; END $$;

CREATE FUNCTION pc_property(p_id text) RETURNS property LANGUAGE plpgsql AS $$
DECLARE p property;
BEGIN
  SELECT * INTO p FROM property WHERE id = nullif(p_id, '')::uuid FOR UPDATE;
  IF NOT FOUND THEN PERFORM pc_fail('not_found', 'No client with that id.'); END IF;
  RETURN p;
END $$;

-- The hotel's own audit log also shows what Cynatech did to its account.
CREATE FUNCTION pc_hotel_audit(p_property uuid, u platform_user, p_action text, p_data jsonb) RETURNS void LANGUAGE sql AS $$
  INSERT INTO audit_event (property_id, actor_label, action, entity, data) VALUES (p_property, 'Cynatech: ' || u.name, p_action, 'property', coalesce(p_data, '{}'))
$$;

-- ---------------------------------------------------------------- reads
CREATE FUNCTION pc_clients(u platform_user, a jsonb) RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT coalesce(jsonb_agg(x ORDER BY x->>'name'), '[]') FROM (
    SELECT jsonb_build_object('id', p.id, 'slug', p.slug, 'name', p.name, 'legalName', p.legal_name, 'city', p.city, 'stateCode', p.state_code, 'gstin', p.gstin,
      'mode', p.mode, 'plan', p.plan, 'status', p.status, 'trialEndsAt', p.trial_ends_at, 'validUntil', p.valid_until, 'suspendedReason', p.suspended_reason,
      'createdAt', p.created_at, 'licenceChangedAt', p.licence_changed_at,
      'device', k.device, 'hasKey', k.id IS NOT NULL, 'keyRevoked', k.revoked_at IS NOT NULL, 'activatedAt', k.activated_at, 'renewedAt', k.last_renewed_at,
      'syncedAt', rs.synced_at, 'appVersion', rs.app_version, 'backupAt', rs.backup_at, 'backupCopyAt', rs.backup_copy_at,
      'openAlerts', (SELECT count(*) FROM licence_alert la WHERE la.property_id = p.id AND la.seen_at IS NULL),
      'seriousAlerts', (SELECT count(*) FROM licence_alert la WHERE la.property_id = p.id AND la.seen_at IS NULL
         AND la.kind IN ('reuse_attempt', 'revoked_key_used', 'renewal_rejected', 'tamper_reported')),
      'owner', (SELECT jsonb_build_object('id', o.id, 'name', o.name, 'mobile', o.mobile, 'email', o.email, 'status', o.status)
         FROM app_user o WHERE o.property_id = p.id AND o.role = 'owner' AND o.status <> 'removed'),
      'staff', (SELECT count(*) FROM app_user s WHERE s.property_id = p.id AND s.status = 'active'),
      'openRequests', (SELECT count(*) FROM identity_request r WHERE r.property_id = p.id AND r.status = 'open'),
      'lastPaymentAt', (SELECT max(sp.at) FROM subscription_payment sp WHERE sp.property_id = p.id)) AS x
    FROM property p
    LEFT JOIN LATERAL (SELECT * FROM licence_key lk WHERE lk.property_id = p.id ORDER BY (lk.revoked_at IS NULL) DESC, lk.created_at DESC LIMIT 1) k ON true
    LEFT JOIN replica_status rs ON rs.property_id = p.id
    WHERE a->>'id' IS NULL OR p.id = (a->>'id')::uuid
  ) q
$$;

CREATE FUNCTION pc_client(u platform_user, a jsonb) RETURNS jsonb LANGUAGE plpgsql STABLE AS $$
DECLARE pid uuid := (a->>'id')::uuid; c jsonb;
BEGIN
  c := pc_clients(u, jsonb_build_object('id', pid))->0;
  IF c IS NULL THEN PERFORM pc_fail('not_found', 'No client with that id.'); END IF;
  RETURN jsonb_build_object('client', c,
    'identity', (SELECT jsonb_build_object('name', name, 'legalName', legal_name, 'address', address, 'city', city, 'gstin', gstin, 'regime', regime,
       'stateCode', state_code, 'invoicePrefix', invoice_prefix, 'logoUrl', logo_url) FROM property WHERE id = pid),
    'keys', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', id, 'device', device, 'activatedAt', activated_at, 'revokedAt', revoked_at, 'renewedAt', last_renewed_at,
       'createdAt', created_at, 'activations', activation_count) ORDER BY created_at DESC), '[]') FROM licence_key WHERE property_id = pid),
    'users', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'role', role, 'status', status, 'mobile', mobile, 'email', email,
       'locked', coalesce(locked_until > now(), false) OR coalesce(pin_locked_until > now(), false), 'failed', failed_logins, 'lastActiveAt', last_active_at,
       'sessions', (SELECT count(*) FROM session s WHERE s.user_id = au.id AND s.revoked_at IS NULL AND s.expires_at > now()))
       ORDER BY (role <> 'owner'), name), '[]') FROM app_user au WHERE property_id = pid AND status <> 'removed'),
    'payments', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', id, 'at', at, 'amountPaise', amount_paise, 'mode', mode, 'reference', reference,
       'from', period_from, 'to', period_to, 'by', recorded_by, 'note', note) ORDER BY at DESC), '[]') FROM subscription_payment WHERE property_id = pid),
    'notes', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', id, 'at', at, 'author', author, 'body', body) ORDER BY at DESC), '[]') FROM client_note WHERE property_id = pid),
    'alerts', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', id, 'at', at, 'kind', kind, 'detail', detail, 'seenAt', seen_at, 'seenBy', seen_by) ORDER BY at DESC), '[]')
       FROM (SELECT * FROM licence_alert WHERE property_id = pid ORDER BY at DESC LIMIT 30) la),
    'requests', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', id, 'at', at, 'by', requested_by_name, 'changes', changes, 'note', note, 'status', status,
       'handledBy', handled_by, 'handledAt', handled_at, 'reply', reply) ORDER BY at DESC), '[]') FROM identity_request WHERE property_id = pid),
    'support', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', id, 'agent', agent_name, 'reason', reason, 'readOnly', read_only, 'createdAt', created_at,
       'expiresAt', expires_at, 'usedAt', used_at, 'endedAt', ended_at, 'active', ended_at IS NULL AND expires_at > now()) ORDER BY created_at DESC), '[]')
       FROM (SELECT * FROM support_session WHERE property_id = pid ORDER BY created_at DESC LIMIT 10) ss),
    'timeline', (SELECT coalesce(jsonb_agg(jsonb_build_object('at', at, 'who', actor_label, 'action', action, 'data', data) ORDER BY id DESC), '[]')
       FROM (SELECT * FROM console_audit WHERE property_id = pid ORDER BY id DESC LIMIT 80) ca));
END $$;

-- ---------------------------------------------------------------- licence keys (also used by `pnpm --filter @pahuna/db licences`)
CREATE FUNCTION pc_key_revoke(p_property uuid, p_by text) RETURNS integer LANGUAGE plpgsql AS $$
DECLARE n integer := 0; k record;
BEGIN
  FOR k IN UPDATE licence_key SET revoked_at = now() WHERE property_id = p_property AND revoked_at IS NULL RETURNING id LOOP
    INSERT INTO audit_event (property_id, actor_label, action, entity, entity_id) VALUES (p_property, p_by, 'licence.revoked', 'licence_key', k.id::text);
    n := n + 1;
  END LOOP;
  UPDATE property SET licence_changed_at = now() WHERE id = p_property;
  RETURN n;
END $$;

CREATE FUNCTION pc_key_issue(p_property uuid, p_key_hash bytea, p_by text) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE m text; kid uuid;
BEGIN
  SELECT mode INTO m FROM property WHERE id = p_property;
  IF m IS NULL THEN PERFORM pc_fail('not_found', 'No client with that id.'); END IF;
  IF m <> 'local' THEN PERFORM pc_fail('not_offline', 'This client uses the online version; it has no activation key.'); END IF;
  UPDATE licence_key SET revoked_at = now() WHERE property_id = p_property AND revoked_at IS NULL;
  INSERT INTO licence_key (property_id, key_hash) VALUES (p_property, p_key_hash) RETURNING id INTO kid;
  INSERT INTO audit_event (property_id, actor_label, action, entity, entity_id) VALUES (p_property, p_by, 'licence.key_issued', 'licence_key', kid::text);
  UPDATE property SET licence_changed_at = now() WHERE id = p_property;
  RETURN kid;
END $$;

-- ---------------------------------------------------------------- new client
CREATE FUNCTION pc_create_client(u platform_user, a jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE pid uuid; o jsonb := a->'owner'; trial int := coalesce((a->>'trialDays')::int, 0); st text;
BEGIN
  IF EXISTS (SELECT 1 FROM property WHERE slug = a->>'slug') THEN PERFORM pc_fail('slug_taken', 'That web address is already used by another client.'); END IF;
  st := CASE WHEN trial > 0 THEN 'trial' ELSE 'active' END;
  INSERT INTO property (slug, name, legal_name, address, city, gstin, regime, state_code, invoice_prefix, plan, status, trial_ends_at, valid_until, mode, licence_changed_at)
  VALUES (a->>'slug', a->>'name', a->>'legalName', coalesce(a->>'address', ''), coalesce(a->>'city', ''), nullif(a->>'gstin', ''), a->>'regime',
    coalesce(left(nullif(a->>'gstin', ''), 2), a->>'stateCode', '05'), a->>'invoicePrefix', a->>'plan', st,
    CASE WHEN trial > 0 THEN now() + make_interval(days => trial) END,
    CASE WHEN trial = 0 AND a->>'validUntil' IS NOT NULL THEN ((a->>'validUntil')::date + 1)::timestamp AT TIME ZONE 'Asia/Kolkata' END,
    a->>'mode', now())
  RETURNING id INTO pid;
  INSERT INTO app_user (property_id, name, mobile, email, role, status, invite_token_hash, invite_expires_at)
  VALUES (pid, o->>'name', nullif(o->>'mobile', ''), nullif(o->>'email', ''), 'owner', 'invited', decode(a->>'inviteHash', 'hex'),
    now() + make_interval(hours => coalesce((a->>'inviteHours')::int, 72)));
  IF a->>'mode' = 'local' THEN PERFORM pc_key_issue(pid, decode(a->>'keyHash', 'hex'), 'Cynatech: ' || u.name); END IF;
  IF a->>'enquiryId' IS NOT NULL THEN
    UPDATE enquiry SET status = 'won', property_id = pid, handled_by = u.name, handled_at = now() WHERE id = (a->>'enquiryId')::bigint;
  END IF;
  PERFORM pc_hotel_audit(pid, u, 'client.created', jsonb_build_object('plan', a->>'plan', 'mode', a->>'mode', 'status', st));
  RETURN jsonb_build_object('id', pid, 'propertyId', pid, 'audit', jsonb_build_object('slug', a->>'slug', 'name', a->>'name', 'mode', a->>'mode', 'plan', a->>'plan',
    'status', st, 'trialDays', trial, 'owner', o->>'name', 'enquiryId', a->'enquiryId'));
END $$;

-- ---------------------------------------------------------------- subscription
CREATE FUNCTION pc_set_plan(u platform_user, a jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE p property := pc_property(a->>'id');
BEGIN
  IF p.plan = a->>'plan' THEN PERFORM pc_fail('no_change', 'The client is already on that plan.'); END IF;
  UPDATE property SET plan = a->>'plan', licence_changed_at = now() WHERE id = p.id;
  PERFORM pc_hotel_audit(p.id, u, 'subscription.plan', jsonb_build_object('before', p.plan, 'after', a->>'plan'));
  RETURN jsonb_build_object('propertyId', p.id, 'audit', jsonb_build_object('before', jsonb_build_object('plan', p.plan), 'after', jsonb_build_object('plan', a->>'plan'), 'reason', a->>'reason'));
END $$;

CREATE FUNCTION pc_extend_trial(u platform_user, a jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE p property := pc_property(a->>'id'); v_until timestamptz;
BEGIN
  IF p.status <> 'trial' THEN PERFORM pc_fail('not_on_trial', 'Only a client on trial can have the trial extended.'); END IF;
  v_until := greatest(p.trial_ends_at, now()) + make_interval(days => (a->>'days')::int);
  UPDATE property SET trial_ends_at = v_until, licence_changed_at = now() WHERE id = p.id;
  PERFORM pc_hotel_audit(p.id, u, 'subscription.trial_extended', jsonb_build_object('before', p.trial_ends_at, 'after', v_until));
  RETURN jsonb_build_object('propertyId', p.id, 'trialEndsAt', v_until,
    'audit', jsonb_build_object('before', jsonb_build_object('trialEndsAt', p.trial_ends_at), 'after', jsonb_build_object('trialEndsAt', v_until), 'days', (a->>'days')::int));
END $$;

CREATE FUNCTION pc_record_payment(u platform_user, a jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE p property := pc_property(a->>'id'); v_until timestamptz; st text; pay bigint;
BEGIN
  v_until := greatest(coalesce(p.valid_until, '-infinity'), ((a->>'to')::date + 1)::timestamp AT TIME ZONE 'Asia/Kolkata');
  st := CASE WHEN p.status = 'suspended' THEN 'suspended' ELSE 'active' END;   -- paying doesn't lift a suspension by itself
  INSERT INTO subscription_payment (property_id, amount_paise, mode, reference, period_from, period_to, recorded_by, note)
  VALUES (p.id, (a->>'amountPaise')::bigint, a->>'mode', nullif(a->>'reference', ''), (a->>'from')::date, (a->>'to')::date, u.name, nullif(a->>'note', ''))
  RETURNING id INTO pay;
  UPDATE property SET valid_until = v_until, status = st, licence_changed_at = now() WHERE id = p.id;
  PERFORM pc_hotel_audit(p.id, u, 'subscription.paid', jsonb_build_object('validUntil', v_until));
  RETURN jsonb_build_object('propertyId', p.id, 'validUntil', v_until, 'status', st,
    'audit', jsonb_build_object('payment', pay, 'amountPaise', (a->>'amountPaise')::bigint, 'mode', a->>'mode', 'reference', a->>'reference', 'from', a->>'from', 'to', a->>'to',
      'before', jsonb_build_object('status', p.status, 'validUntil', p.valid_until), 'after', jsonb_build_object('status', st, 'validUntil', v_until)));
END $$;

CREATE FUNCTION pc_suspend(u platform_user, a jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE p property := pc_property(a->>'id');
BEGIN
  IF p.status = 'suspended' THEN PERFORM pc_fail('no_change', 'This client is already suspended.'); END IF;
  UPDATE property SET status = 'suspended', suspended_reason = a->>'reason', licence_changed_at = now() WHERE id = p.id;
  PERFORM pc_hotel_audit(p.id, u, 'subscription.suspended', jsonb_build_object('reason', a->>'reason'));
  RETURN jsonb_build_object('propertyId', p.id, 'audit', jsonb_build_object('before', jsonb_build_object('status', p.status), 'after', jsonb_build_object('status', 'suspended'), 'reason', a->>'reason'));
END $$;

CREATE FUNCTION pc_resume(u platform_user, a jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE p property := pc_property(a->>'id'); st text;
BEGIN
  IF p.status <> 'suspended' THEN PERFORM pc_fail('no_change', 'This client is not suspended.'); END IF;
  st := CASE WHEN p.valid_until IS NOT NULL OR p.trial_ends_at IS NULL THEN 'active' ELSE 'trial' END;
  UPDATE property SET status = st, suspended_reason = NULL, licence_changed_at = now() WHERE id = p.id;
  PERFORM pc_hotel_audit(p.id, u, 'subscription.resumed', jsonb_build_object('reason', a->>'reason'));
  RETURN jsonb_build_object('propertyId', p.id, 'audit', jsonb_build_object('before', jsonb_build_object('status', 'suspended', 'reason', p.suspended_reason),
    'after', jsonb_build_object('status', st), 'reason', a->>'reason'));
END $$;

-- ---------------------------------------------------------------- identity (only Cynatech changes it)
CREATE FUNCTION pc_edit_identity(u platform_user, a jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE p property := pc_property(a->>'id'); f jsonb := a->'fields'; v_before jsonb; v_after jsonb; n property;
BEGIN
  UPDATE property SET
    name = coalesce(f->>'name', name), legal_name = coalesce(f->>'legalName', legal_name), address = coalesce(f->>'address', address), city = coalesce(f->>'city', city),
    gstin = CASE WHEN f ? 'gstin' THEN nullif(f->>'gstin', '') ELSE gstin END, regime = coalesce(f->>'regime', regime),
    state_code = CASE WHEN f ? 'gstin' AND nullif(f->>'gstin', '') IS NOT NULL THEN left(f->>'gstin', 2) ELSE state_code END,
    invoice_prefix = coalesce(f->>'invoicePrefix', invoice_prefix),
    logo_url = CASE WHEN f ? 'logoUrl' THEN nullif(f->>'logoUrl', '') ELSE logo_url END,
    licence_changed_at = now()
  WHERE id = p.id RETURNING * INTO n;
  SELECT jsonb_object_agg(k, o.v), jsonb_object_agg(k, nw.v) INTO v_before, v_after
  FROM jsonb_each(to_jsonb(p)) o(k, v) JOIN jsonb_each(to_jsonb(n)) nw(k, v) USING (k)
  WHERE k IN ('name', 'legal_name', 'address', 'city', 'gstin', 'regime', 'state_code', 'invoice_prefix', 'logo_url') AND o.v IS DISTINCT FROM nw.v;
  IF v_before IS NULL THEN PERFORM pc_fail('no_change', 'Nothing was changed.'); END IF;
  IF a->>'requestId' IS NOT NULL THEN
    UPDATE identity_request SET status = 'done', handled_by = u.name, handled_at = now(), reply = nullif(a->>'reply', '')
    WHERE id = (a->>'requestId')::bigint AND property_id = p.id AND status = 'open';
  END IF;
  PERFORM pc_hotel_audit(p.id, u, 'identity.changed', jsonb_build_object('before', v_before, 'after', v_after));
  RETURN jsonb_build_object('propertyId', p.id, 'audit', jsonb_build_object('before', v_before, 'after', v_after, 'requestId', a->'requestId'));
END $$;

CREATE FUNCTION pc_requests(u platform_user, a jsonb) RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'at', r.at, 'propertyId', r.property_id, 'property', p.name, 'slug', p.slug, 'by', r.requested_by_name,
    'changes', r.changes, 'note', r.note, 'status', r.status, 'handledBy', r.handled_by, 'handledAt', r.handled_at, 'reply', r.reply,
    'current', jsonb_build_object('name', p.name, 'legalName', p.legal_name, 'address', p.address, 'city', p.city, 'gstin', p.gstin, 'invoicePrefix', p.invoice_prefix, 'logoUrl', p.logo_url))
    ORDER BY (r.status <> 'open'), r.at DESC), '[]')
  FROM identity_request r JOIN property p ON p.id = r.property_id
  WHERE coalesce(a->>'status', 'open') = 'all' OR r.status = coalesce(a->>'status', 'open')
$$;

CREATE FUNCTION pc_handle_request(u platform_user, a jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE r identity_request;
BEGIN
  UPDATE identity_request SET status = a->>'status', handled_by = u.name, handled_at = now(), reply = nullif(a->>'reply', '')
  WHERE id = (a->>'requestId')::bigint AND status = 'open' RETURNING * INTO r;
  IF NOT FOUND THEN PERFORM pc_fail('not_found', 'No open request with that number.'); END IF;
  RETURN jsonb_build_object('propertyId', r.property_id, 'audit', jsonb_build_object('requestId', r.id, 'status', r.status, 'reply', r.reply));
END $$;

CREATE FUNCTION pc_add_note(u platform_user, a jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE p property := pc_property(a->>'id'); nid bigint;
BEGIN
  INSERT INTO client_note (property_id, author, body) VALUES (p.id, u.name, a->>'body') RETURNING id INTO nid;
  RETURN jsonb_build_object('propertyId', p.id, 'audit', jsonb_build_object('note', nid));
END $$;

-- ---------------------------------------------------------------- offline licence
CREATE FUNCTION pc_revoke_key(u platform_user, a jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE p property := pc_property(a->>'id'); n integer;
BEGIN
  n := pc_key_revoke(p.id, 'Cynatech: ' || u.name);
  IF n = 0 THEN PERFORM pc_fail('no_key', 'This client has no live key.'); END IF;
  RETURN jsonb_build_object('propertyId', p.id, 'audit', jsonb_build_object('revoked', n, 'reason', a->>'reason'));
END $$;

CREATE FUNCTION pc_move_pc(u platform_user, a jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE p property := pc_property(a->>'id'); old text; kid uuid;
BEGIN
  SELECT device INTO old FROM licence_key WHERE property_id = p.id AND revoked_at IS NULL;
  kid := pc_key_issue(p.id, decode(a->>'keyHash', 'hex'), 'Cynatech: ' || u.name);
  RETURN jsonb_build_object('propertyId', p.id, 'audit', jsonb_build_object('oldDevice', old, 'newKey', kid, 'reason', a->>'reason'));
END $$;

-- ---------------------------------------------------------------- owner account help
CREATE FUNCTION pc_owner_reset(u platform_user, a jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE p property := pc_property(a->>'id'); o app_user; kind text;
BEGIN
  SELECT * INTO o FROM app_user WHERE property_id = p.id AND role = 'owner' AND status <> 'removed';
  IF NOT FOUND THEN PERFORM pc_fail('no_owner', 'This client has no owner account.'); END IF;
  IF o.status = 'invited' THEN   -- never set a password: a fresh invite link instead
    UPDATE app_user SET invite_token_hash = decode(a->>'tokenHash', 'hex'), invite_expires_at = now() + interval '72 hours' WHERE id = o.id;
    kind := 'invite';
  ELSE
    UPDATE app_user SET reset_token_hash = decode(a->>'tokenHash', 'hex'), reset_expires_at = now() + interval '24 hours' WHERE id = o.id;
    kind := 'reset';
  END IF;
  PERFORM pc_hotel_audit(p.id, u, 'owner.' || kind || '_link', jsonb_build_object('owner', o.name));
  RETURN jsonb_build_object('propertyId', p.id, 'kind', kind, 'slug', p.slug, 'mode', p.mode, 'owner', jsonb_build_object('name', o.name, 'mobile', o.mobile),
    'audit', jsonb_build_object('kind', kind, 'owner', o.name));
END $$;

CREATE FUNCTION pc_unlock_user(u platform_user, a jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE p property := pc_property(a->>'id'); x app_user;
BEGIN
  UPDATE app_user SET failed_logins = 0, locked_until = NULL, pin_failed = 0, pin_locked_until = NULL
  WHERE id = (a->>'userId')::uuid AND property_id = p.id RETURNING * INTO x;
  IF NOT FOUND THEN PERFORM pc_fail('not_found', 'No such person at this client.'); END IF;
  PERFORM pc_hotel_audit(p.id, u, 'user.unlocked', jsonb_build_object('user', x.name));
  RETURN jsonb_build_object('propertyId', p.id, 'audit', jsonb_build_object('user', x.name, 'userId', x.id));
END $$;

CREATE FUNCTION pc_sign_out_all(u platform_user, a jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE p property := pc_property(a->>'id'); n integer;
BEGIN
  UPDATE session SET revoked_at = now() WHERE property_id = p.id AND revoked_at IS NULL
    AND (a->>'userId' IS NULL OR user_id = (a->>'userId')::uuid);
  GET DIAGNOSTICS n = ROW_COUNT;
  PERFORM pc_hotel_audit(p.id, u, 'sessions.signed_out', jsonb_build_object('sessions', n, 'userId', a->>'userId'));
  RETURN jsonb_build_object('propertyId', p.id, 'ended', n, 'audit', jsonb_build_object('sessions', n, 'userId', a->>'userId'));
END $$;

-- ---------------------------------------------------------------- "Open as client"
CREATE FUNCTION pc_open_support(u platform_user, a jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE p property := pc_property(a->>'id'); ro boolean := coalesce((a->>'readOnly')::boolean, true); s support_session;
  mins int := least(greatest(coalesce((a->>'minutes')::int, 30), 5), 60);
BEGIN
  IF NOT ro AND u.role <> 'admin' THEN PERFORM pc_fail('role_not_allowed', 'Only an admin can open a client with changes allowed.'); END IF;
  IF NOT EXISTS (SELECT 1 FROM app_user WHERE property_id = p.id AND role = 'owner' AND status = 'active') THEN
    PERFORM pc_fail('no_owner_yet', 'The owner has not set a password yet, so there is no account to view.');
  END IF;
  INSERT INTO support_session (property_id, platform_user_id, agent_name, reason, token_hash, read_only, expires_at)
  VALUES (p.id, u.id, u.name, a->>'reason', decode(a->>'tokenHash', 'hex'), ro, now() + make_interval(mins => mins)) RETURNING * INTO s;
  PERFORM pc_hotel_audit(p.id, u, 'support.opened', jsonb_build_object('agent', u.name, 'reason', s.reason, 'readOnly', ro, 'until', s.expires_at));
  RETURN jsonb_build_object('propertyId', p.id, 'supportId', s.id, 'expiresAt', s.expires_at, 'slug', p.slug, 'mode', p.mode,
    'audit', jsonb_build_object('supportId', s.id, 'reason', s.reason, 'readOnly', ro, 'minutes', mins));
END $$;

CREATE FUNCTION pc_end_support(u platform_user, a jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE s support_session;
BEGIN
  UPDATE support_session SET ended_at = now() WHERE id = (a->>'supportId')::uuid AND ended_at IS NULL RETURNING * INTO s;
  IF NOT FOUND THEN PERFORM pc_fail('not_found', 'That support session has already ended.'); END IF;
  UPDATE session SET revoked_at = now() WHERE support_id = s.id AND revoked_at IS NULL;
  PERFORM pc_hotel_audit(s.property_id, u, 'support.ended', jsonb_build_object('agent', s.agent_name));
  RETURN jsonb_build_object('propertyId', s.property_id, 'audit', jsonb_build_object('supportId', s.id));
END $$;

-- ---------------------------------------------------------------- enquiries from the product site
CREATE FUNCTION pc_enquiries(u platform_user, a jsonb) RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'at', e.at, 'name', e.name, 'phone', e.phone, 'email', e.email, 'hotel', e.hotel, 'city', e.city,
    'rooms', e.rooms, 'wants', e.wants, 'edition', e.edition, 'message', e.message, 'lang', e.lang, 'status', e.status, 'note', e.note,
    'handledBy', e.handled_by, 'handledAt', e.handled_at, 'propertyId', e.property_id) ORDER BY e.at DESC, e.id DESC), '[]')
  FROM (SELECT * FROM enquiry WHERE coalesce(a->>'status', 'all') = 'all' OR status = a->>'status' ORDER BY at DESC LIMIT 500) e
$$;

CREATE FUNCTION pc_update_enquiry(u platform_user, a jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE e enquiry; b text;
BEGIN
  SELECT status INTO b FROM enquiry WHERE id = (a->>'enquiryId')::bigint;
  UPDATE enquiry SET status = coalesce(a->>'status', status), note = CASE WHEN a ? 'note' THEN nullif(a->>'note', '') ELSE note END,
    handled_by = u.name, handled_at = now() WHERE id = (a->>'enquiryId')::bigint RETURNING * INTO e;
  IF NOT FOUND THEN PERFORM pc_fail('not_found', 'No enquiry with that number.'); END IF;
  RETURN jsonb_build_object('audit', jsonb_build_object('enquiryId', e.id, 'hotel', e.hotel, 'before', b, 'after', e.status));
END $$;

-- ---------------------------------------------------------------- announcements
CREATE FUNCTION announcements_for(p_property uuid) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', id, 'en', message_en, 'hi', message_hi, 'tone', tone, 'at', at, 'endsAt', ends_at) ORDER BY at DESC), '[]')
  FROM announcement WHERE ended_at IS NULL AND ends_at > now() AND (properties IS NULL OR p_property = ANY (properties))
$$;

CREATE FUNCTION pc_announcements(u platform_user, a jsonb) RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', n.id, 'at', n.at, 'en', n.message_en, 'hi', n.message_hi, 'tone', n.tone, 'endsAt', n.ends_at, 'endedAt', n.ended_at,
    'by', n.created_by, 'active', n.ended_at IS NULL AND n.ends_at > now(),
    'to', CASE WHEN n.properties IS NULL THEN NULL ELSE (SELECT jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name)) FROM property p WHERE p.id = ANY (n.properties)) END)
    ORDER BY n.at DESC), '[]')
  FROM (SELECT * FROM announcement ORDER BY at DESC LIMIT 100) n
$$;

CREATE FUNCTION pc_announce(u platform_user, a jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE nid bigint; targets uuid[]; t uuid;
BEGIN
  IF jsonb_typeof(a->'properties') = 'array' THEN SELECT array_agg(x::uuid) INTO targets FROM jsonb_array_elements_text(a->'properties') x; END IF;
  INSERT INTO announcement (message_en, message_hi, tone, properties, ends_at, created_by)
  VALUES (a->>'en', nullif(a->>'hi', ''), coalesce(a->>'tone', 'info'), targets, ((a->>'until')::date + 1)::timestamp AT TIME ZONE 'Asia/Kolkata', u.name) RETURNING id INTO nid;
  -- Cloud hotels see it at once (the live stream); offline PCs get it with their next sync reply.
  FOR t IN SELECT id FROM property WHERE targets IS NULL OR id = ANY (targets) LOOP
    PERFORM pg_notify('pahuna_live', json_build_object('p', t, 't', 'notice')::text);
  END LOOP;
  RETURN jsonb_build_object('id', nid, 'audit', jsonb_build_object('announcement', nid, 'en', a->>'en', 'to', coalesce(to_jsonb(targets), '"all"'), 'until', a->>'until'));
END $$;

CREATE FUNCTION pc_end_announcement(u platform_user, a jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE n announcement; t uuid;
BEGIN
  UPDATE announcement SET ended_at = now() WHERE id = (a->>'announcementId')::bigint AND ended_at IS NULL RETURNING * INTO n;
  IF NOT FOUND THEN PERFORM pc_fail('not_found', 'That announcement has already ended.'); END IF;
  FOR t IN SELECT id FROM property WHERE n.properties IS NULL OR id = ANY (n.properties) LOOP
    PERFORM pg_notify('pahuna_live', json_build_object('p', t, 't', 'notice')::text);
  END LOOP;
  RETURN jsonb_build_object('audit', jsonb_build_object('announcement', n.id));
END $$;

-- ---------------------------------------------------------------- console users
CREATE FUNCTION pc_users(u platform_user, a jsonb) RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', id, 'email', email, 'name', name, 'role', role, 'active', active, 'createdAt', created_at,
    'deactivatedAt', deactivated_at, 'locked', coalesce(locked_until > now(), false),
    'lastSignIn', (SELECT max(created_at) FROM platform_session s WHERE s.user_id = pu.id)) ORDER BY active DESC, name), '[]')
  FROM platform_user pu
$$;

CREATE FUNCTION pc_add_user(u platform_user, a jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE nid uuid;
BEGIN
  IF EXISTS (SELECT 1 FROM platform_user WHERE email = lower(a->>'email')) THEN PERFORM pc_fail('email_taken', 'There is already a console account with that email.'); END IF;
  INSERT INTO platform_user (email, name, role, password_hash, totp_secret) VALUES (lower(a->>'email'), a->>'name', a->>'role', a->>'passwordHash', a->>'totpSecret')
  RETURNING id INTO nid;
  RETURN jsonb_build_object('id', nid, 'audit', jsonb_build_object('user', nid, 'email', lower(a->>'email'), 'role', a->>'role'));
END $$;

CREATE FUNCTION pc_deactivate_user(u platform_user, a jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE x platform_user;
BEGIN
  IF (a->>'userId')::uuid = u.id THEN PERFORM pc_fail('not_yourself', 'You can''t deactivate your own account.'); END IF;
  UPDATE platform_user SET active = false, deactivated_at = now() WHERE id = (a->>'userId')::uuid AND active RETURNING * INTO x;
  IF NOT FOUND THEN PERFORM pc_fail('not_found', 'No active console account with that id.'); END IF;
  UPDATE platform_session SET ended_at = now() WHERE user_id = x.id AND ended_at IS NULL;
  RETURN jsonb_build_object('audit', jsonb_build_object('user', x.id, 'email', x.email));
END $$;

CREATE FUNCTION pc_audit_log(u platform_user, a jsonb) RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'at', c.at, 'who', c.actor_label, 'action', c.action, 'propertyId', c.property_id, 'property', p.name, 'data', c.data)
    ORDER BY c.id DESC), '[]')
  FROM (SELECT * FROM console_audit WHERE a->>'propertyId' IS NULL OR property_id = (a->>'propertyId')::uuid ORDER BY id DESC LIMIT 300) c
  LEFT JOIN property p ON p.id = c.property_id
$$;

-- ---------------------------------------------------------------- plans & pricing
CREATE FUNCTION pc_prices(u platform_user, a jsonb) RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('plan', plan, 'basis', basis, 'monthlyPaise', monthly_paise, 'yearlyMonths', yearly_months,
    'updatedAt', updated_at, 'updatedBy', updated_by) ORDER BY array_position(ARRAY['rooms', 'rest', 'both'], plan)), '[]')
  FROM (SELECT d.plan, coalesce(pp.basis, 'flat') AS basis, coalesce(pp.monthly_paise, d.paise) AS monthly_paise, coalesce(pp.yearly_months, 10) AS yearly_months,
          pp.updated_at, pp.updated_by
        FROM (VALUES ('rooms', 99900), ('rest', 99900), ('both', 169900)) d(plan, paise) LEFT JOIN plan_price pp ON pp.plan = d.plan) x
$$;

CREATE FUNCTION pc_set_price(u platform_user, a jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE b plan_price; n plan_price;
BEGIN
  SELECT * INTO b FROM plan_price WHERE plan = a->>'plan' FOR UPDATE;
  INSERT INTO plan_price (plan, basis, monthly_paise, yearly_months, updated_at, updated_by)
  VALUES (a->>'plan', a->>'basis', (a->>'monthlyPaise')::bigint, (a->>'yearlyMonths')::int, now(), u.name)
  ON CONFLICT (plan) DO UPDATE SET basis = excluded.basis, monthly_paise = excluded.monthly_paise, yearly_months = excluded.yearly_months,
    updated_at = excluded.updated_at, updated_by = excluded.updated_by
  RETURNING * INTO n;
  RETURN jsonb_build_object('audit', jsonb_build_object('plan', n.plan,
    'before', jsonb_build_object('basis', b.basis, 'monthlyPaise', b.monthly_paise, 'yearlyMonths', b.yearly_months),
    'after', jsonb_build_object('basis', n.basis, 'monthlyPaise', n.monthly_paise, 'yearlyMonths', n.yearly_months)));
END $$;

CREATE FUNCTION pc_ack_alert(u platform_user, a jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE x licence_alert;
BEGIN
  UPDATE licence_alert SET seen_at = now(), seen_by = left(u.name, 60) WHERE id = (a->>'alertId')::bigint AND seen_at IS NULL RETURNING * INTO x;
  IF NOT FOUND THEN PERFORM pc_fail('not_found', 'No open alert with that number.'); END IF;
  RETURN jsonb_build_object('propertyId', x.property_id, 'audit', jsonb_build_object('alert', x.id, 'kind', x.kind));
END $$;

-- ---------------------------------------------------------------- the one entry point
CREATE FUNCTION platform_call(p_sess bytea, p_action text, p_args jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE u platform_user; roles text[] := pc_roles(p_action); r jsonb;
BEGIN
  IF roles IS NULL THEN RAISE EXCEPTION 'unknown console action' USING ERRCODE = '22023'; END IF;
  SELECT pu.* INTO u FROM platform_session s JOIN platform_user pu ON pu.id = s.user_id
  WHERE s.token_hash = p_sess AND s.ended_at IS NULL AND s.expires_at > now() AND pu.active;
  IF NOT FOUND THEN RAISE EXCEPTION 'console session not valid' USING ERRCODE = '28000'; END IF;
  IF NOT u.role = ANY (roles) THEN RAISE EXCEPTION 'role % may not %', u.role, p_action USING ERRCODE = '42501'; END IF;
  EXECUTE format('SELECT pc_%s($1, $2)', p_action) INTO r USING u, coalesce(p_args, '{}'::jsonb);
  IF r ? 'audit' THEN   -- every change is logged, in the same transaction
    INSERT INTO console_audit (actor_id, actor_label, action, property_id, data) VALUES (u.id, u.name, p_action, nullif(r->>'propertyId', '')::uuid, r->'audit');
    r := r - 'audit';
  END IF;
  RETURN r;
END $$;

-- What the offline PC hears in each sync reply: renew now if Cynatech changed the licence since, and the announcements.
CREATE FUNCTION sync_reply(p_property uuid) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT jsonb_build_object('licenceChangedAt', (SELECT licence_changed_at FROM property WHERE id = p_property), 'notices', announcements_for(p_property))
$$;

-- What a renewed licence carries besides the plan and dates: the identity, so an edit in the console reaches the PC.
CREATE FUNCTION licence_identity(p_property uuid) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT jsonb_build_object('name', name, 'legalName', legal_name, 'address', address, 'city', city, 'gstin', gstin, 'regime', regime,
    'stateCode', state_code, 'invoicePrefix', invoice_prefix) FROM property WHERE id = p_property
$$;

-- ---------------------------------------------------------------- ownership and grants
GRANT SELECT, INSERT, UPDATE ON property, licence_key, app_user, session, enquiry, identity_request, support_session,
  client_note, subscription_payment, announcement, plan_price, platform_user, platform_session TO pahuna_platform;
GRANT SELECT, INSERT ON console_audit, audit_event TO pahuna_platform;   -- SELECT: the audit hash chain reads the previous entry
GRANT SELECT ON licence_alert, replica_status TO pahuna_platform;
GRANT UPDATE (seen_at, seen_by) ON licence_alert TO pahuna_platform;
DO $$ DECLARE f regprocedure; BEGIN
  FOR f IN SELECT p.oid::regprocedure FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
           WHERE n.nspname = 'public' AND (p.proname LIKE 'pc\_%' OR p.proname IN ('platform_call', 'sync_reply', 'announcements_for', 'licence_identity')) LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pahuna_platform', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
  END LOOP;
END $$;
GRANT EXECUTE ON FUNCTION platform_call(bytea, text, jsonb), sync_reply(uuid), announcements_for(uuid), licence_identity(uuid) TO pahuna_app;
-- The command line (`pnpm --filter @pahuna/db licences`) runs as the database owner and uses the same key functions.
GRANT EXECUTE ON FUNCTION pc_key_revoke(uuid, text), pc_key_issue(uuid, bytea, text), pc_fail(text, text) TO CURRENT_USER;
