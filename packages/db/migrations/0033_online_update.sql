-- 1.3.0: updates over the internet for the offline PC. Cynatech offers a released build (Console → Releases) with its
-- signed update file (the same pahuna-update.json as the USB update) and a download address. Every sync reply carries
-- the newest offer; the PC downloads it in the background, checks Cynatech's signature and the file's hash, and shows
-- the owner an "Update now" banner. Nothing installs by itself: the installer is not code-signed yet, so Windows may
-- ask a question that nobody is there to answer at night.

ALTER TABLE known_build
  ADD COLUMN update_file  jsonb,
  ADD COLUMN download_url text CHECK (download_url ~ '^https?://' AND length(download_url) <= 500),
  ADD COLUMN whats_new    text NOT NULL DEFAULT '' CHECK (length(whats_new) <= 600),
  ADD COLUMN whats_new_hi text NOT NULL DEFAULT '' CHECK (length(whats_new_hi) <= 600),
  ADD COLUMN offered_at   timestamptz,
  ADD COLUMN offered_by   text,
  ADD CONSTRAINT known_build_offer_complete CHECK (offered_at IS NULL OR (update_file IS NOT NULL AND download_url IS NOT NULL));

GRANT UPDATE (update_file, download_url, whats_new, whats_new_hi, offered_at, offered_by) ON known_build TO pahuna_platform;

CREATE OR REPLACE FUNCTION pc_releases(u platform_user, a jsonb) RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', b.id, 'version', b.version, 'hash', b.manifest_hash, 'releasedOn', b.released_on, 'notes', b.notes,
    'addedBy', b.added_by, 'addedAt', b.added_at, 'pcs', (SELECT count(*) FROM replica_status rs WHERE rs.manifest_hash = b.manifest_hash),
    'offer', CASE WHEN b.offered_at IS NOT NULL THEN jsonb_build_object('url', b.download_url, 'whatsNew', b.whats_new, 'whatsNewHi', b.whats_new_hi,
      'at', b.offered_at, 'by', b.offered_by, 'size', b.update_file->'payload'->'size') END)
    ORDER BY b.released_on DESC, b.id DESC), '[]') FROM known_build b
$$;

-- The signature itself is checked by every PC (it holds Cynatech's release public key); here only the shape and the
-- version, so a file for another build can't be offered by mistake.
CREATE FUNCTION pc_offer_update(u platform_user, a jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE b known_build; f jsonb := a->'file';
BEGIN
  SELECT * INTO b FROM known_build WHERE id = (a->>'id')::bigint;
  IF NOT FOUND THEN PERFORM pc_fail('not_found', 'That release is not on the list.'); END IF;
  IF jsonb_typeof(f->'payload') IS DISTINCT FROM 'object' OR jsonb_typeof(f->'signature') IS DISTINCT FROM 'string' OR f->'payload'->>'product' IS DISTINCT FROM 'pahuna-offline' THEN
    PERFORM pc_fail('bad_update_file', 'That is not a Pahuna update file. Paste the whole pahuna-update.json from the build.');
  END IF;
  IF f->'payload'->>'version' IS DISTINCT FROM b.version THEN
    PERFORM pc_fail('bad_update_file', format('That update file is for Pahuna %s, not %s.', f->'payload'->>'version', b.version));
  END IF;
  UPDATE known_build SET update_file = f, download_url = a->>'url', whats_new = coalesce(a->>'whatsNew', ''), whats_new_hi = coalesce(a->>'whatsNewHi', ''),
    offered_at = now(), offered_by = u.name WHERE id = b.id;
  RETURN jsonb_build_object('audit', jsonb_build_object('version', b.version, 'url', a->>'url'));
END $$;

CREATE FUNCTION pc_withdraw_update(u platform_user, a jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE b known_build;
BEGIN
  UPDATE known_build SET offered_at = NULL, offered_by = u.name WHERE id = (a->>'id')::bigint AND offered_at IS NOT NULL RETURNING * INTO b;
  IF NOT FOUND THEN PERFORM pc_fail('not_found', 'That release is not being offered.'); END IF;
  RETURN jsonb_build_object('audit', jsonb_build_object('version', b.version));
END $$;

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
    ('offer_update', '{admin}'), ('withdraw_update', '{admin}')
  ) v(a, r) WHERE a = p_action
$$;

-- The sync reply also carries the newest build on offer (the PC decides whether it is newer than its own).
CREATE OR REPLACE FUNCTION sync_reply(p_property uuid) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT jsonb_build_object('licenceChangedAt', (SELECT licence_changed_at FROM property WHERE id = p_property), 'notices', announcements_for(p_property),
    'update', (SELECT jsonb_build_object('file', b.update_file, 'url', b.download_url, 'whatsNew', b.whats_new, 'whatsNewHi', b.whats_new_hi)
      FROM known_build b WHERE b.offered_at IS NOT NULL
      ORDER BY string_to_array(split_part(b.version, '-', 1), '.')::int[] DESC, b.offered_at DESC LIMIT 1))
$$;

DO $$ DECLARE f regprocedure; BEGIN
  FOR f IN SELECT p.oid::regprocedure FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
           WHERE n.nspname = 'public' AND p.proname IN ('pc_releases', 'pc_offer_update', 'pc_withdraw_update', 'pc_roles', 'sync_reply') LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pahuna_platform', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
  END LOOP;
END $$;
