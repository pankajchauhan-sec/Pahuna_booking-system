-- 0003 Offline edition activation (cloud side).
-- A Windows PC sends its activation key; the cloud ties the key to that one computer and returns what the PC needs to
-- run on its own: the property, the owner's login (password hash, never the password), and the plan.
-- Runs before any tenant context exists, so it is a SECURITY DEFINER function owned by a role that may bypass RLS,
-- and it returns only what activation needs.

ALTER TABLE licence_key ADD COLUMN device_fingerprint text;
ALTER TABLE licence_key ADD COLUMN activation_count int NOT NULL DEFAULT 0;

DO $$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'pahuna_licensor') THEN
    CREATE ROLE pahuna_licensor NOLOGIN BYPASSRLS;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION activate_licence(p_key_hash bytea, p_fingerprint text, p_device_name text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE k licence_key; p property; o app_user;
BEGIN
  SELECT * INTO k FROM licence_key WHERE key_hash = p_key_hash FOR UPDATE;
  IF NOT FOUND OR k.revoked_at IS NOT NULL THEN RETURN jsonb_build_object('error', 'unknown_key'); END IF;
  -- One key, one computer. Reinstalling on the same computer is fine; another computer needs Cynatech to move the key.
  IF k.device_fingerprint IS NOT NULL AND k.device_fingerprint <> p_fingerprint THEN
    RETURN jsonb_build_object('error', 'already_active', 'device', k.device);
  END IF;
  SELECT * INTO p FROM property WHERE id = k.property_id;
  IF p.mode <> 'local' THEN RETURN jsonb_build_object('error', 'not_offline_plan'); END IF;
  SELECT * INTO o FROM app_user WHERE property_id = p.id AND role = 'owner' AND status <> 'removed';
  UPDATE licence_key SET device_fingerprint = p_fingerprint, device = left(p_device_name, 80),
    activated_at = coalesce(activated_at, now()), activation_count = activation_count + 1 WHERE id = k.id;
  INSERT INTO audit_event (property_id, actor_label, action, entity, entity_id, data)
    VALUES (p.id, 'Activation', 'licence.activated', 'licence_key', k.id::text, jsonb_build_object('device', left(p_device_name, 80)));
  RETURN jsonb_build_object(
    'property', jsonb_build_object('id', p.id, 'slug', p.slug, 'name', p.name, 'legal_name', p.legal_name, 'address', p.address, 'city', p.city,
      'gstin', p.gstin, 'regime', p.regime, 'state_code', p.state_code, 'invoice_prefix', p.invoice_prefix, 'plan', p.plan,
      'status', p.status, 'trial_ends_at', p.trial_ends_at, 'valid_until', p.valid_until),
    'owner', jsonb_build_object('id', o.id, 'name', o.name, 'email', o.email, 'mobile', o.mobile, 'password_hash', o.password_hash, 'pin_hash', o.pin_hash));
END $$;

GRANT SELECT, UPDATE ON licence_key TO pahuna_licensor;
GRANT SELECT ON property, app_user TO pahuna_licensor;
GRANT SELECT, INSERT ON audit_event TO pahuna_licensor;  -- SELECT: the hash-chain trigger reads the previous entry
ALTER FUNCTION activate_licence(bytea, text, text) OWNER TO pahuna_licensor;
REVOKE ALL ON FUNCTION activate_licence(bytea, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION activate_licence(bytea, text, text) TO pahuna_app;
