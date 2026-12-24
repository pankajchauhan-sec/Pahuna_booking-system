-- 1.4.2: how each offline PC's sync is going, as the PC itself reports it.
-- After every sync attempt (every 2 minutes while Pahuna runs, and after "Sync now") the PC sends a small signed note:
-- when it last tried, when the cloud last took its changes, how many changes are waiting, and the problem in a short
-- code (for example net:ENOTFOUND, timeout, http_413). This note goes out even when the sync itself fails, so the
-- console shows why a PC isn't syncing instead of only "5 days ago".
-- Cynatech can also ask a PC to send all its data again ("Send everything again"): the PC hears it in the reply.
CREATE TABLE pc_sync_health (
  property_id    uuid PRIMARY KEY REFERENCES property(id),
  reported_at    timestamptz NOT NULL DEFAULT now(),
  tried_at       timestamptz,
  pushed_at      timestamptz,
  last_error     text CHECK (length(last_error) <= 120),
  waiting        int,
  app_version    text CHECK (length(app_version) <= 40),
  resend_asked_at timestamptz,
  resend_asked_by text CHECK (length(resend_asked_by) <= 60),
  resent_at      timestamptz
);
ALTER TABLE pc_sync_health ENABLE ROW LEVEL SECURITY; ALTER TABLE pc_sync_health FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON pc_sync_health USING (property_id = current_property_id());

-- The PC's note (signature already checked by the API). The reply says whether Cynatech asked for everything again.
CREATE FUNCTION sync_health_note(p_property uuid, p jsonb) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE h pc_sync_health;
BEGIN
  INSERT INTO pc_sync_health (property_id, reported_at, tried_at, pushed_at, last_error, waiting, app_version, resent_at)
    VALUES (p_property, now(), (p->>'triedAt')::timestamptz, (p->>'pushedAt')::timestamptz, left(p->>'lastError', 120),
      (p->>'waiting')::int, left(p->>'appVersion', 40), (p->>'resentAt')::timestamptz)
  ON CONFLICT (property_id) DO UPDATE SET reported_at = now(), tried_at = excluded.tried_at, pushed_at = excluded.pushed_at,
    last_error = excluded.last_error, waiting = excluded.waiting, app_version = excluded.app_version,
    resent_at = coalesce(excluded.resent_at, pc_sync_health.resent_at)
  RETURNING * INTO h;
  -- Asked and not yet done (the PC says when it last queued everything again).
  RETURN jsonb_build_object('resend', h.resend_asked_at IS NOT NULL AND (h.resent_at IS NULL OR h.resent_at < h.resend_asked_at));
END $$;
ALTER FUNCTION sync_health_note(uuid, jsonb) OWNER TO pahuna_licensor;
REVOKE ALL ON FUNCTION sync_health_note(uuid, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION sync_health_note(uuid, jsonb) TO pahuna_app;
GRANT SELECT, INSERT, UPDATE ON pc_sync_health TO pahuna_licensor;

-- Console: "Send everything again" (the PC queues every row again and sends it with its next sync).
CREATE FUNCTION pc_resend_all(u platform_user, a jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE p property := pc_property(a->>'id');
BEGIN
  IF p.mode <> 'local' THEN PERFORM pc_fail('not_offline', 'Only an offline PC sends its data to the cloud.'); END IF;
  INSERT INTO pc_sync_health (property_id, reported_at, resend_asked_at, resend_asked_by) VALUES (p.id, now(), now(), left(u.name, 60))
  ON CONFLICT (property_id) DO UPDATE SET resend_asked_at = now(), resend_asked_by = left(u.name, 60);
  PERFORM pc_hotel_audit(p.id, u, 'sync.resend_asked', '{}'::jsonb);
  RETURN jsonb_build_object('propertyId', p.id, 'asked', true, 'audit', '{}'::jsonb);
END $$;

-- The client page also shows the PC's last note.
ALTER FUNCTION pc_client(platform_user, jsonb) RENAME TO pc_client_oo;
CREATE FUNCTION pc_client(u platform_user, a jsonb) RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT pc_client_oo(u, a) || jsonb_build_object('syncHealth', (SELECT jsonb_build_object('reportedAt', h.reported_at, 'triedAt', h.tried_at,
      'pushedAt', h.pushed_at, 'lastError', h.last_error, 'waiting', h.waiting, 'appVersion', h.app_version,
      'resendAskedAt', h.resend_asked_at, 'resendAskedBy', h.resend_asked_by, 'resentAt', h.resent_at)
    FROM pc_sync_health h WHERE h.property_id = (a->>'id')::uuid))
$$;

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
    ('pc_reset_code', '{admin,support}'), ('releases', '{admin,support,sales}'), ('add_release', '{admin}'),
    ('set_on_site', '{admin,sales}'), ('set_brand', '{admin}'),
    ('offer_update', '{admin}'), ('withdraw_update', '{admin}'), ('set_online_orders', '{admin}'),
    ('resend_all', '{admin,support}')
  ) v(a, r) WHERE a = p_action
$$;

-- Website: an uploaded logo (a small PNG/WebP picture, checked when it was saved) shows too, not only an https link.
-- The website's own rules allow data: pictures; anything else becomes the initials.
CREATE OR REPLACE FUNCTION site_clients() RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('name', name, 'city', city, 'logo',
      CASE WHEN logo_url ~ '^https://' THEN logo_url
           WHEN logo_url ~ '^data:image/(png|webp|jpeg);base64,[A-Za-z0-9+/=]+$' AND length(logo_url) <= 140000 THEN logo_url END) ORDER BY created_at, name), '[]')
  FROM (SELECT name, city, logo_url, created_at FROM property WHERE show_on_site
          AND (status = 'trial' AND trial_ends_at > now() OR status = 'active' AND (valid_until IS NULL OR valid_until > now())) ORDER BY created_at, name LIMIT 60) p
$$;

DO $$ DECLARE f regprocedure; BEGIN
  FOR f IN SELECT p.oid::regprocedure FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
           WHERE n.nspname = 'public' AND p.proname IN ('pc_resend_all', 'pc_client', 'pc_client_oo', 'pc_roles', 'site_clients') LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pahuna_platform', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
  END LOOP;
END $$;
GRANT EXECUTE ON FUNCTION site_clients() TO pahuna_app;
GRANT SELECT, INSERT, UPDATE ON pc_sync_health TO pahuna_platform;
