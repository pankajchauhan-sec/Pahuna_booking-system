-- 0004 Licence renewal, revocation and alerts for Cynatech (cloud side).
-- Each offline PC holds its own device key (created at activation). Renewal requests are signed with it, so a copied
-- licence or a spoofed computer id can't renew. Anything suspicious becomes a licence_alert row for the Cynatech
-- dashboard: a key tried on another PC, a revoked key in use, a failed renewal, tampering reported by the PC, a wrong clock.

ALTER TABLE licence_key ADD COLUMN device_public_key text;
ALTER TABLE licence_key ADD COLUMN last_renewed_at timestamptz;

CREATE TABLE licence_alert (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  at             timestamptz NOT NULL DEFAULT now(),
  property_id    uuid REFERENCES property(id),           -- null when the key is unknown (someone guessing keys)
  licence_key_id uuid REFERENCES licence_key(id),
  kind           text NOT NULL CHECK (kind IN ('reuse_attempt', 'revoked_key_used', 'unknown_key', 'renewal_rejected', 'tamper_reported', 'clock_wrong')),
  detail         jsonb NOT NULL DEFAULT '{}',
  seen_at        timestamptz,                            -- acknowledged on the Cynatech dashboard
  seen_by        text
);
CREATE INDEX licence_alert_open ON licence_alert (at DESC) WHERE seen_at IS NULL;
-- Cynatech-only data: the hotel-facing app role gets no access at all.

-- Activation now also stores the PC's device key and raises alerts. Replaces the 0003 version (new parameters).
DROP FUNCTION activate_licence(bytea, text, text);
CREATE FUNCTION activate_licence(p_key_hash bytea, p_fingerprint text, p_device_name text, p_device_key text, p_ip text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE k licence_key; p property; o app_user;
  d jsonb := jsonb_build_object('device', left(p_device_name, 80), 'fingerprint', left(p_fingerprint, 12), 'ip', left(p_ip, 64));
BEGIN
  SELECT * INTO k FROM licence_key WHERE key_hash = p_key_hash FOR UPDATE;
  IF NOT FOUND THEN
    INSERT INTO licence_alert (kind, detail) VALUES ('unknown_key', d);
    RETURN jsonb_build_object('error', 'unknown_key');
  END IF;
  IF k.revoked_at IS NOT NULL THEN
    INSERT INTO licence_alert (property_id, licence_key_id, kind, detail) VALUES (k.property_id, k.id, 'revoked_key_used', d || '{"during": "activation"}');
    RETURN jsonb_build_object('error', 'unknown_key');
  END IF;
  -- One key, one computer. Reinstalling on the same computer is fine; another computer needs Cynatech to move the key.
  IF k.device_fingerprint IS NOT NULL AND k.device_fingerprint <> p_fingerprint THEN
    INSERT INTO licence_alert (property_id, licence_key_id, kind, detail)
      VALUES (k.property_id, k.id, 'reuse_attempt', d || jsonb_build_object('activeOn', k.device));
    RETURN jsonb_build_object('error', 'already_active', 'device', k.device);
  END IF;
  SELECT * INTO p FROM property WHERE id = k.property_id;
  IF p.mode <> 'local' THEN RETURN jsonb_build_object('error', 'not_offline_plan'); END IF;
  SELECT * INTO o FROM app_user WHERE property_id = p.id AND role = 'owner' AND status <> 'removed';
  UPDATE licence_key SET device_fingerprint = p_fingerprint, device = left(p_device_name, 80), device_public_key = p_device_key,
    activated_at = coalesce(activated_at, now()), activation_count = activation_count + 1 WHERE id = k.id;
  INSERT INTO audit_event (property_id, actor_label, action, entity, entity_id, data)
    VALUES (p.id, 'Activation', 'licence.activated', 'licence_key', k.id::text, jsonb_build_object('device', left(p_device_name, 80)));
  RETURN jsonb_build_object(
    'property', jsonb_build_object('id', p.id, 'slug', p.slug, 'name', p.name, 'legal_name', p.legal_name, 'address', p.address, 'city', p.city,
      'gstin', p.gstin, 'regime', p.regime, 'state_code', p.state_code, 'invoice_prefix', p.invoice_prefix, 'plan', p.plan,
      'status', p.status, 'trial_ends_at', p.trial_ends_at, 'valid_until', p.valid_until),
    'owner', jsonb_build_object('id', o.id, 'name', o.name, 'email', o.email, 'mobile', o.mobile, 'password_hash', o.password_hash, 'pin_hash', o.pin_hash));
END $$;

-- Step 1 of a renewal: which device key should have signed it? The key row tied to this PC (live or revoked), else the
-- live key of the property (so a mismatch can be reported against it).
CREATE FUNCTION licence_device(p_property_id uuid, p_fingerprint text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT jsonb_build_object('keyId', id, 'publicKey', CASE WHEN device_fingerprint = p_fingerprint THEN device_public_key END)
  FROM licence_key WHERE property_id = p_property_id
  ORDER BY (device_fingerprint = p_fingerprint) DESC NULLS LAST, (revoked_at IS NULL) DESC, created_at DESC LIMIT 1
$$;

-- Step 2: the API has checked the signature (p_signed_ok). Record what the PC reported, raise alerts, return what to sign.
-- A revoked key still gets a reply: a licence with status 'suspended', so the PC becomes view-only (data stays readable).
CREATE FUNCTION renew_licence(p_key_id uuid, p_fingerprint text, p_signed_ok boolean, p_ip text, p_pc_time timestamptz, p_reports jsonb)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE k licence_key; p property; d jsonb := jsonb_build_object('fingerprint', left(p_fingerprint, 12), 'ip', left(p_ip, 64));
BEGIN
  SELECT * INTO k FROM licence_key WHERE id = p_key_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('error', 'rejected'); END IF;
  IF NOT p_signed_ok OR k.device_fingerprint IS DISTINCT FROM p_fingerprint THEN
    INSERT INTO licence_alert (property_id, licence_key_id, kind, detail) VALUES (k.property_id, k.id, 'renewal_rejected', d || jsonb_build_object('activeOn', k.device));
    RETURN jsonb_build_object('error', 'rejected');
  END IF;
  INSERT INTO licence_alert (property_id, licence_key_id, kind, at, detail)
    SELECT k.property_id, k.id, 'tamper_reported', now(), r || d
    FROM jsonb_array_elements(coalesce(p_reports, '[]')) WITH ORDINALITY AS x(r, n) WHERE n <= 20;
  IF abs(extract(epoch FROM now() - p_pc_time)) > 600 THEN
    INSERT INTO licence_alert (property_id, licence_key_id, kind, detail)
      VALUES (k.property_id, k.id, 'clock_wrong', d || jsonb_build_object('pcTime', p_pc_time, 'serverTime', now()));
  END IF;
  IF k.revoked_at IS NOT NULL THEN
    INSERT INTO licence_alert (property_id, licence_key_id, kind, detail) VALUES (k.property_id, k.id, 'revoked_key_used', d || '{"during": "renewal"}');
  END IF;
  UPDATE licence_key SET last_renewed_at = now() WHERE id = k.id;
  SELECT * INTO p FROM property WHERE id = k.property_id;
  INSERT INTO audit_event (property_id, actor_label, action, entity, entity_id, data)
    VALUES (p.id, 'Licence', 'licence.renewed', 'licence_key', k.id::text, jsonb_build_object('revoked', k.revoked_at IS NOT NULL));
  RETURN jsonb_build_object('property', jsonb_build_object('id', p.id, 'slug', p.slug, 'name', p.name, 'plan', p.plan,
    'status', CASE WHEN k.revoked_at IS NOT NULL THEN 'suspended' ELSE p.status END, 'trial_ends_at', p.trial_ends_at, 'valid_until', p.valid_until));
END $$;

GRANT SELECT, INSERT ON licence_alert TO pahuna_licensor;
ALTER FUNCTION activate_licence(bytea, text, text, text, text) OWNER TO pahuna_licensor;
ALTER FUNCTION licence_device(uuid, text) OWNER TO pahuna_licensor;
ALTER FUNCTION renew_licence(uuid, text, boolean, text, timestamptz, jsonb) OWNER TO pahuna_licensor;
REVOKE ALL ON FUNCTION activate_licence(bytea, text, text, text, text), licence_device(uuid, text),
  renew_licence(uuid, text, boolean, text, timestamptz, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION activate_licence(bytea, text, text, text, text), licence_device(uuid, text),
  renew_licence(uuid, text, boolean, text, timestamptz, jsonb) TO pahuna_app;
