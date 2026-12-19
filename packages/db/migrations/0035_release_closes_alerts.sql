-- 1.4.1: adding a build in Console → Releases also closes the open "Unknown build" alerts for that fingerprint.
-- A PC that installs a new build before Cynatech registers it raises the alert at its first sync; once the build is
-- registered, that alert is no longer a warning, so it shouldn't stay open on the client page.
CREATE OR REPLACE FUNCTION pc_add_release(u platform_user, a jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE b known_build; closed int;
BEGIN
  INSERT INTO known_build (version, manifest_hash, released_on, notes, added_by)
    VALUES (a->>'version', lower(a->>'hash'), (a->>'releasedOn')::date, coalesce(a->>'notes', ''), u.name) RETURNING * INTO b;
  UPDATE licence_alert SET seen_at = now(), seen_by = left(u.name, 60)
    WHERE kind = 'unknown_build' AND seen_at IS NULL AND detail->>'hash' = b.manifest_hash;
  GET DIAGNOSTICS closed = ROW_COUNT;
  RETURN jsonb_build_object('id', b.id, 'closedAlerts', closed,
    'audit', jsonb_build_object('version', b.version, 'hash', b.manifest_hash, 'releasedOn', b.released_on, 'notes', b.notes, 'closedAlerts', closed));
END $$;
ALTER FUNCTION pc_add_release(platform_user, jsonb) OWNER TO pahuna_platform;
REVOKE ALL ON FUNCTION pc_add_release(platform_user, jsonb) FROM PUBLIC;

-- Alerts already open for builds Cynatech has since registered (for example 1.4.0, installed before it was added).
UPDATE licence_alert a SET seen_at = now(), seen_by = 'Releases'
  WHERE a.kind = 'unknown_build' AND a.seen_at IS NULL AND EXISTS (SELECT 1 FROM known_build b WHERE b.manifest_hash = a.detail->>'hash');
