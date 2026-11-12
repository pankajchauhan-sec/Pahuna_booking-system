-- 0018 Go-live essentials (S10, 2026-11-12): people choose their own PIN and language (D-41); the offline owner's
-- one-time reset code (D-77); one licence used from two networks in turns (D-36); builds Cynatech never released
-- (D-38); the setup wizard's progress; nothing new for "Download all my data" (it reads what is there).

-- ---------------------------------------------------------------- people (D-41)
ALTER TABLE app_user ADD COLUMN lang text CHECK (lang IN ('en', 'hi'));
GRANT UPDATE (lang) ON app_user TO pahuna_app;

-- ---------------------------------------------------------------- setup wizard: which steps are done or skipped
ALTER TABLE property_setting ADD COLUMN setup_steps jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(setup_steps) = 'object');
GRANT UPDATE (setup_steps) ON property_setting TO pahuna_app;

-- ---------------------------------------------------------------- the PC's reset codes (D-77)
-- On the hotel's PC: which one-time codes were used (day + slot), so a code works once even if it is read out twice.
CREATE TABLE pc_reset_use (
  property_id uuid NOT NULL REFERENCES property(id),
  day         date NOT NULL,
  slot        smallint NOT NULL CHECK (slot BETWEEN 0 AND 7),
  used_at     timestamptz NOT NULL DEFAULT now(),
  user_id     uuid REFERENCES app_user(id),
  PRIMARY KEY (property_id, day, slot)
);
ALTER TABLE pc_reset_use ENABLE ROW LEVEL SECURITY;
ALTER TABLE pc_reset_use FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON pc_reset_use USING (property_id = current_property_id()) WITH CHECK (property_id = current_property_id());
GRANT SELECT, INSERT ON pc_reset_use TO pahuna_app;

-- On the cloud: which codes Cynatech made (never the code itself: it is worked out again from the licence key).
CREATE TABLE pc_reset_issue (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  property_id uuid NOT NULL REFERENCES property(id),
  day         date NOT NULL,
  slot        smallint NOT NULL CHECK (slot BETWEEN 0 AND 7),
  created_by  text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  expires_at  timestamptz NOT NULL,
  UNIQUE (property_id, day, slot)
);

-- ---------------------------------------------------------------- where each licence renews and syncs from (D-36)
CREATE TABLE licence_seen (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  licence_key_id uuid NOT NULL REFERENCES licence_key(id),
  at             timestamptz NOT NULL DEFAULT clock_timestamp(),
  net            text NOT NULL CHECK (length(net) <= 64),
  kind           text NOT NULL CHECK (kind IN ('renew', 'sync')),
  seq            bigint
);
CREATE INDEX licence_seen_key ON licence_seen (licence_key_id, at);

ALTER TABLE licence_alert DROP CONSTRAINT licence_alert_kind_check;
ALTER TABLE licence_alert ADD CONSTRAINT licence_alert_kind_check
  CHECK (kind IN ('reuse_attempt', 'revoked_key_used', 'unknown_key', 'renewal_rejected', 'tamper_reported', 'clock_wrong', 'unknown_build'));

/*
 * Called on every renewal and sync (the API has already checked the PC's signature). Two signals, each alerting at
 * most once a day per licence:
 *  - networks: today (India time) the licence used two or more networks in turns, with at least three switches
 *    (A B A B). One switch to a phone hotspot, or there and back, is a normal day.
 *  - sessions: a counter that only ever grows on one PC (the audit sequence at renewal, the sync position) came in
 *    lower than one already seen today from another network: two copies, each with its own database.
 */
CREATE FUNCTION licence_seen_note(p_key uuid, p_net text, p_kind text, p_seq bigint) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE k licence_key; today date := (now() AT TIME ZONE 'Asia/Kolkata')::date; nets text[]; switches int; behind bigint;
BEGIN
  IF p_net IS NULL THEN RETURN; END IF;
  SELECT * INTO k FROM licence_key WHERE id = p_key;
  IF NOT FOUND THEN RETURN; END IF;
  IF p_seq IS NOT NULL THEN
    SELECT max(seq) INTO behind FROM licence_seen WHERE licence_key_id = p_key AND kind = p_kind AND net <> p_net AND seq > p_seq
      AND at > now() - interval '1 day';
  END IF;
  -- A sync every 2 minutes from the same network adds nothing to the picture: keep one row per half hour per network.
  IF p_kind = 'sync' AND EXISTS (SELECT 1 FROM (SELECT net, at FROM licence_seen WHERE licence_key_id = p_key ORDER BY at DESC, id DESC LIMIT 1) l
      WHERE l.net = p_net AND l.at > now() - interval '30 minutes') AND behind IS NULL THEN
    RETURN;
  END IF;
  INSERT INTO licence_seen (licence_key_id, net, kind, seq) VALUES (p_key, left(p_net, 64), p_kind, p_seq);
  SELECT array_agg(net ORDER BY at, id) INTO nets FROM licence_seen WHERE licence_key_id = p_key AND (at AT TIME ZONE 'Asia/Kolkata')::date = today;
  SELECT count(*) INTO switches FROM (SELECT n, lag(n) OVER (ORDER BY i) AS prev FROM unnest(nets) WITH ORDINALITY AS x(n, i)) s WHERE prev IS NOT NULL AND n <> prev;
  IF switches >= 3 AND (SELECT count(DISTINCT n) FROM unnest(nets) n) >= 2 AND NOT EXISTS (SELECT 1 FROM licence_alert WHERE licence_key_id = p_key
      AND kind = 'reuse_attempt' AND detail->>'rule' = 'networks' AND (at AT TIME ZONE 'Asia/Kolkata')::date = today) THEN
    INSERT INTO licence_alert (property_id, licence_key_id, kind, detail) VALUES (k.property_id, k.id, 'reuse_attempt',
      jsonb_build_object('rule', 'networks', 'device', k.device, 'networks', (SELECT jsonb_agg(DISTINCT n) FROM unnest(nets) n), 'switches', switches));
  END IF;
  IF behind IS NOT NULL AND NOT EXISTS (SELECT 1 FROM licence_alert WHERE licence_key_id = p_key
      AND kind = 'reuse_attempt' AND detail->>'rule' = 'sessions' AND at > now() - interval '1 day') THEN
    INSERT INTO licence_alert (property_id, licence_key_id, kind, detail) VALUES (k.property_id, k.id, 'reuse_attempt',
      jsonb_build_object('rule', 'sessions', 'device', k.device, 'what', p_kind, 'net', p_net, 'seq', p_seq, 'seenHigher', behind));
  END IF;
END $$;

-- ---------------------------------------------------------------- builds Cynatech released (D-38)
CREATE TABLE known_build (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  version       text NOT NULL CHECK (version ~ '^\d+\.\d+\.\d+' AND length(version) <= 40),
  manifest_hash text NOT NULL UNIQUE CHECK (manifest_hash ~ '^[0-9a-f]{64}$'),
  released_on   date NOT NULL,
  notes         text NOT NULL DEFAULT '' CHECK (length(notes) <= 500),
  added_by      text NOT NULL,
  added_at      timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE replica_status ADD COLUMN manifest_hash text;

/*
 * Called with each renewal and sync that says which build is running (PCs from S10 on). A hash Cynatech never listed
 * in Releases raises one alert per hotel and hash; a packaged build that sends no hash at all does too. Unpackaged
 * development runs say version "dev" and no hash. A cracked build can lie here, so this is a signal, not proof.
 */
CREATE FUNCTION build_seen(p_key uuid, p_version text, p_hash text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE k licence_key; h text := lower(nullif(p_hash, ''));
BEGIN
  SELECT * INTO k FROM licence_key WHERE id = p_key;
  IF NOT FOUND THEN RETURN; END IF;
  UPDATE replica_status SET manifest_hash = h WHERE property_id = k.property_id;
  IF h IS NULL AND coalesce(p_version, 'dev') = 'dev' THEN RETURN; END IF;
  IF h IS NOT NULL AND EXISTS (SELECT 1 FROM known_build WHERE manifest_hash = h) THEN RETURN; END IF;
  IF EXISTS (SELECT 1 FROM licence_alert WHERE property_id = k.property_id AND kind = 'unknown_build' AND detail->>'hash' IS NOT DISTINCT FROM h) THEN RETURN; END IF;
  INSERT INTO licence_alert (property_id, licence_key_id, kind, detail)
    VALUES (k.property_id, k.id, 'unknown_build', jsonb_build_object('version', left(p_version, 40), 'hash', h, 'device', k.device));
END $$;

ALTER FUNCTION licence_seen_note(uuid, text, text, bigint) OWNER TO pahuna_licensor;
ALTER FUNCTION build_seen(uuid, text, text) OWNER TO pahuna_licensor;
REVOKE ALL ON FUNCTION licence_seen_note(uuid, text, text, bigint), build_seen(uuid, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION licence_seen_note(uuid, text, text, bigint), build_seen(uuid, text, text) TO pahuna_app;
GRANT SELECT, INSERT ON licence_seen TO pahuna_licensor;
GRANT SELECT ON known_build, licence_key TO pahuna_licensor;
GRANT UPDATE (manifest_hash) ON replica_status TO pahuna_licensor;

-- ---------------------------------------------------------------- console actions (mirrors CONSOLE_ACTIONS)
CREATE OR REPLACE FUNCTION pc_roles(p_action text) RETURNS text[] LANGUAGE sql IMMUTABLE AS $$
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
    ('prices', '{admin,support,sales}'), ('set_price', '{admin}'), ('ack_alert', '{admin,support}'),
    ('pc_reset_code', '{admin,support}'), ('releases', '{admin,support,sales}'), ('add_release', '{admin}')
  ) v(a, r) WHERE a = p_action
$$;

/*
 * "PC reset code" for an offline client's owner (D-77). Picks today's next free slot; the API works the code out from
 * the licence key and shows it once. The PC holds commitments for the days its last licence covers, so the PC must
 * have renewed (or activated) within the licence's 60 days.
 */
CREATE FUNCTION pc_pc_reset_code(u platform_user, a jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE p property := pc_property(a->>'id'); k licence_key; o app_user; today date := (now() AT TIME ZONE 'Asia/Kolkata')::date; s smallint; until timestamptz;
BEGIN
  IF p.mode <> 'local' THEN PERFORM pc_fail('not_offline', 'This client uses the online version: send the owner a reset link instead.'); END IF;
  SELECT * INTO k FROM licence_key WHERE property_id = p.id AND revoked_at IS NULL AND activated_at IS NOT NULL ORDER BY created_at DESC LIMIT 1;
  IF NOT FOUND THEN PERFORM pc_fail('not_activated', 'This client''s PC is not activated yet. The owner sets a password while activating.'); END IF;
  IF greatest(k.activated_at, coalesce(k.last_renewed_at, k.activated_at)) < now() - interval '59 days' THEN
    PERFORM pc_fail('licence_old', 'The PC has not renewed for two months, so it can''t check a code. Connect it to the internet first.');
  END IF;
  SELECT * INTO o FROM app_user WHERE property_id = p.id AND role = 'owner' AND status <> 'removed';
  SELECT min(x) INTO s FROM generate_series(0, 1) x WHERE NOT EXISTS (SELECT 1 FROM pc_reset_issue WHERE property_id = p.id AND day = today AND slot = x);
  IF s IS NULL THEN PERFORM pc_fail('no_slot', 'Two reset codes were already made for this PC today. The next one can be made tomorrow.'); END IF;
  until := now() + interval '24 hours';
  INSERT INTO pc_reset_issue (property_id, day, slot, created_by, expires_at) VALUES (p.id, today, s, u.name, until);
  PERFORM pc_hotel_audit(p.id, u, 'owner.pc_reset_code', jsonb_build_object('day', today, 'slot', s, 'owner', o.name));
  RETURN jsonb_build_object('propertyId', p.id, 'day', today, 'slot', s, 'validUntil', until, 'owner', jsonb_build_object('name', o.name, 'mobile', o.mobile),
    'audit', jsonb_build_object('day', today, 'slot', s, 'owner', o.name, 'device', k.device));
END $$;

CREATE FUNCTION pc_releases(u platform_user, a jsonb) RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', b.id, 'version', b.version, 'hash', b.manifest_hash, 'releasedOn', b.released_on, 'notes', b.notes,
    'addedBy', b.added_by, 'addedAt', b.added_at, 'pcs', (SELECT count(*) FROM replica_status rs WHERE rs.manifest_hash = b.manifest_hash))
    ORDER BY b.released_on DESC, b.id DESC), '[]') FROM known_build b
$$;

CREATE FUNCTION pc_add_release(u platform_user, a jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE b known_build;
BEGIN
  INSERT INTO known_build (version, manifest_hash, released_on, notes, added_by)
    VALUES (a->>'version', lower(a->>'hash'), (a->>'releasedOn')::date, coalesce(a->>'notes', ''), u.name) RETURNING * INTO b;
  RETURN jsonb_build_object('id', b.id, 'audit', jsonb_build_object('version', b.version, 'hash', b.manifest_hash, 'releasedOn', b.released_on, 'notes', b.notes));
END $$;

GRANT SELECT, INSERT ON pc_reset_issue, known_build TO pahuna_platform;
GRANT SELECT ON licence_seen TO pahuna_platform;
DO $$ DECLARE f regprocedure; BEGIN
  FOR f IN SELECT p.oid::regprocedure FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
           WHERE n.nspname = 'public' AND p.proname IN ('pc_pc_reset_code', 'pc_releases', 'pc_add_release') LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pahuna_platform', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
  END LOOP;
END $$;
