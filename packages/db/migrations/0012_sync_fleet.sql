-- 0012 Offline sync, the owner's "as of" view, and the Cynatech fleet console (S4, 2026-11-08).
--
-- On the hotel's PC (local mode) every change to a hotel table is noted in sync_change. Whenever the PC is online, the
-- sync agent sends the changed rows, signed with the PC's device key, to the cloud, which keeps the latest copy of each
-- row in replica_row. Sending the same batch twice changes nothing. The owner's phone reads the replica on the cloud,
-- with the time of the last sync ("as of 10:42"). Guest secrets never leave the PC: no encrypted numbers, no ID photos,
-- no passwords or sessions.
-- In the cloud the change log stays off (nothing to sync), so cloud hotels pay nothing for it.

-- ---------------------------------------------------------------- the PC side
CREATE TABLE sync_change (
  id          bigserial PRIMARY KEY,
  property_id uuid NOT NULL,
  tbl         text NOT NULL,
  pk          text NOT NULL,
  at          timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE sync_state (
  property_id uuid PRIMARY KEY REFERENCES property(id),
  pushed_to   bigint NOT NULL DEFAULT 0,            -- last sync_change id the cloud confirmed
  pushed_at   timestamptz,
  tried_at    timestamptz,
  last_error  text
);

-- Turned on by the offline edition at start (ALTER DATABASE … SET pahuna.track_changes = 'on').
CREATE OR REPLACE FUNCTION track_change() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF coalesce(current_setting('pahuna.track_changes', true), 'off') = 'on' THEN
    INSERT INTO sync_change (property_id, tbl, pk)
      VALUES (NEW.property_id, TG_TABLE_NAME, coalesce(to_jsonb(NEW)->>'id', NEW.property_id::text));
  END IF;
  RETURN NULL;
END $$;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['property_setting', 'room_type', 'room', 'guest', 'id_document', 'consent', 'booking', 'stay', 'folio', 'folio_line',
                           'document', 'document_line', 'room_status_event', 'form_c'] LOOP
    EXECUTE format('CREATE TRIGGER %I AFTER INSERT OR UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION track_change()', t || '_sync', t);
  END LOOP;
END $$;

-- ---------------------------------------------------------------- the cloud side
CREATE TABLE replica_row (
  property_id uuid NOT NULL REFERENCES property(id),
  tbl         text NOT NULL,
  pk          text NOT NULL,
  data        jsonb NOT NULL,
  change_id   bigint NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (property_id, tbl, pk)
);

CREATE TABLE replica_status (
  property_id    uuid PRIMARY KEY REFERENCES property(id),
  pushed_to      bigint NOT NULL DEFAULT 0,
  synced_at      timestamptz,
  device         text,
  app_version    text,
  backup_at      timestamptz,
  backup_copy_at timestamptz,
  batches        bigint NOT NULL DEFAULT 0
);

-- The API has checked the PC's signature (as for licence renewal). Rows only ever move forward: an older copy of a row
-- never replaces a newer one, so a replayed or reordered batch is harmless.
CREATE FUNCTION replica_apply(p_property uuid, p_device text, p_to bigint, p_rows jsonb, p_meta jsonb)
RETURNS bigint LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE acked bigint;
BEGIN
  INSERT INTO replica_row (property_id, tbl, pk, data, change_id)
    SELECT p_property, r->>'t', r->>'k', r->'d', (r->>'c')::bigint FROM jsonb_array_elements(p_rows) r
  ON CONFLICT (property_id, tbl, pk) DO UPDATE SET data = excluded.data, change_id = excluded.change_id, received_at = now()
    WHERE replica_row.change_id <= excluded.change_id;
  INSERT INTO replica_status (property_id, pushed_to, synced_at, device, app_version, backup_at, backup_copy_at, batches)
    VALUES (p_property, p_to, now(), left(p_device, 80), left(p_meta->>'appVersion', 40), (p_meta->>'backupAt')::timestamptz, (p_meta->>'backupCopyAt')::timestamptz, 1)
  ON CONFLICT (property_id) DO UPDATE SET pushed_to = greatest(replica_status.pushed_to, excluded.pushed_to), synced_at = now(),
    device = excluded.device, app_version = excluded.app_version, backup_at = coalesce(excluded.backup_at, replica_status.backup_at),
    backup_copy_at = coalesce(excluded.backup_copy_at, replica_status.backup_copy_at), batches = replica_status.batches + 1
  RETURNING pushed_to INTO acked;
  RETURN acked;
END $$;
ALTER FUNCTION replica_apply(uuid, text, bigint, jsonb, jsonb) OWNER TO pahuna_licensor;
REVOKE ALL ON FUNCTION replica_apply(uuid, text, bigint, jsonb, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION replica_apply(uuid, text, bigint, jsonb, jsonb) TO pahuna_app;
GRANT SELECT, INSERT, UPDATE ON replica_row, replica_status TO pahuna_licensor;

-- ---------------------------------------------------------------- Cynatech's console (admin.cynatech.in)
-- Separate people from hotel staff, password + authenticator code always (D-26). Reads across hotels go only through
-- the SECURITY DEFINER functions below, after the API has checked a console session.
CREATE TABLE platform_user (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email         text NOT NULL UNIQUE CHECK (email = lower(email)),
  name          text NOT NULL CHECK (length(name) BETWEEN 2 AND 60),
  password_hash text NOT NULL,
  totp_secret   text NOT NULL,                     -- base32; the authenticator app's shared secret
  active        boolean NOT NULL DEFAULT true,
  failed        int NOT NULL DEFAULT 0,
  locked_until  timestamptz,
  last_totp     bigint,                            -- the last code's time step: a code works once
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE platform_session (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES platform_user(id),
  token_hash  bytea NOT NULL UNIQUE,
  created_at  timestamptz NOT NULL DEFAULT now(),
  expires_at  timestamptz NOT NULL,
  ended_at    timestamptz
);
GRANT SELECT, UPDATE (failed, locked_until, last_totp) ON platform_user TO pahuna_app;
GRANT SELECT, INSERT, UPDATE (ended_at) ON platform_session TO pahuna_app;

-- Every hotel at a glance: mode, plan, licence, last sync and backup, open alerts.
CREATE FUNCTION platform_fleet() RETURNS TABLE (
  id uuid, slug text, name text, city text, mode text, plan text, status text, trial_ends_at timestamptz, valid_until timestamptz,
  device text, key_revoked boolean, activated_at timestamptz, last_renewed_at timestamptz,
  synced_at timestamptz, pushed_to bigint, app_version text, backup_at timestamptz, backup_copy_at timestamptz, open_alerts bigint, serious_alerts bigint
) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT p.id, p.slug, p.name, p.city, p.mode, p.plan, p.status, p.trial_ends_at, p.valid_until,
    k.device, k.revoked_at IS NOT NULL, k.activated_at, k.last_renewed_at,
    rs.synced_at, rs.pushed_to, rs.app_version, rs.backup_at, rs.backup_copy_at,
    (SELECT count(*) FROM licence_alert a WHERE a.property_id = p.id AND a.seen_at IS NULL),
    (SELECT count(*) FROM licence_alert a WHERE a.property_id = p.id AND a.seen_at IS NULL
       AND a.kind IN ('reuse_attempt', 'revoked_key_used', 'renewal_rejected', 'tamper_reported'))
  FROM property p
  LEFT JOIN LATERAL (SELECT * FROM licence_key lk WHERE lk.property_id = p.id ORDER BY (lk.revoked_at IS NULL) DESC, lk.created_at DESC LIMIT 1) k ON true
  LEFT JOIN replica_status rs ON rs.property_id = p.id
  ORDER BY p.name
$$;
CREATE FUNCTION platform_alerts(p_all boolean) RETURNS TABLE (id bigint, at timestamptz, kind text, property text, slug text, detail jsonb, seen_by text, seen_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT a.id, a.at, a.kind, p.name, p.slug, a.detail, a.seen_by, a.seen_at FROM licence_alert a LEFT JOIN property p ON p.id = a.property_id
  WHERE p_all OR a.seen_at IS NULL ORDER BY a.at DESC LIMIT 300
$$;
CREATE FUNCTION platform_ack_alert(p_id bigint, p_by text) RETURNS boolean LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  UPDATE licence_alert SET seen_at = now(), seen_by = left(p_by, 60) WHERE id = p_id AND seen_at IS NULL RETURNING true
$$;
GRANT UPDATE (seen_at, seen_by) ON licence_alert TO pahuna_licensor;
ALTER FUNCTION platform_fleet() OWNER TO pahuna_licensor;
ALTER FUNCTION platform_alerts(boolean) OWNER TO pahuna_licensor;
ALTER FUNCTION platform_ack_alert(bigint, text) OWNER TO pahuna_licensor;
REVOKE ALL ON FUNCTION platform_fleet(), platform_alerts(boolean), platform_ack_alert(bigint, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION platform_fleet(), platform_alerts(boolean), platform_ack_alert(bigint, text) TO pahuna_app;

-- ---------------------------------------------------------------- owner view: the replica, per hotel
ALTER TABLE replica_row ENABLE ROW LEVEL SECURITY; ALTER TABLE replica_row FORCE ROW LEVEL SECURITY;
ALTER TABLE replica_status ENABLE ROW LEVEL SECURITY; ALTER TABLE replica_status FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON replica_row USING (property_id = current_property_id());
CREATE POLICY tenant ON replica_status USING (property_id = current_property_id());
GRANT SELECT ON replica_row, replica_status TO pahuna_app;
-- The licensor role writes replica rows for any hotel (it is BYPASSRLS); the PC side tables are the owner's only.
ALTER TABLE sync_change ENABLE ROW LEVEL SECURITY; ALTER TABLE sync_state ENABLE ROW LEVEL SECURITY;
