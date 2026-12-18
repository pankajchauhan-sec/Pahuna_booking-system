-- A Business details change asked for on an offline PC reaches Cynatech's Requests inbox, like one from the website.
-- The API has already checked the request's signature against the PC's device key (licence_device); this records it.
-- pc_nonce makes a resend of the same request (a retry after a dropped connection) return the first one, not a copy.

ALTER TABLE identity_request ADD COLUMN pc_nonce text UNIQUE CHECK (pc_nonce IS NULL OR length(pc_nonce) BETWEEN 16 AND 64);

CREATE FUNCTION licence_identity_request(p_key_id uuid, p_nonce text, p_by text, p_changes jsonb, p_note text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE k licence_key; r bigint;
BEGIN
  SELECT * INTO k FROM licence_key WHERE id = p_key_id AND revoked_at IS NULL;
  IF NOT FOUND THEN RETURN jsonb_build_object('error', 'rejected'); END IF;
  SELECT id INTO r FROM identity_request WHERE pc_nonce = p_nonce AND property_id = k.property_id;
  IF FOUND THEN RETURN jsonb_build_object('id', r); END IF;
  IF (SELECT count(*) FROM identity_request WHERE property_id = k.property_id AND status = 'open' AND NOT changes ? 'ownerReset') >= 3 THEN
    RETURN jsonb_build_object('error', 'too_many');
  END IF;
  INSERT INTO identity_request (property_id, requested_by_name, changes, note, pc_nonce)
    VALUES (k.property_id, left(p_by, 80), p_changes, nullif(left(p_note, 500), ''), p_nonce) RETURNING id INTO r;
  INSERT INTO audit_event (property_id, actor_label, action, entity, entity_id, data)
    VALUES (k.property_id, left(p_by, 80), 'identity.change_requested', 'identity_request', r::text,
            jsonb_build_object('fields', (SELECT jsonb_agg(x) FROM jsonb_object_keys(p_changes) x), 'from', 'offline_pc'));
  RETURN jsonb_build_object('id', r);
END $$;

ALTER FUNCTION licence_identity_request(uuid, text, text, jsonb, text) OWNER TO pahuna_platform;
REVOKE ALL ON FUNCTION licence_identity_request(uuid, text, text, jsonb, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION licence_identity_request(uuid, text, text, jsonb, text) TO pahuna_app;
