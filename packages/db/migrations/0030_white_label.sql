-- White label (a paid add-on): the client's own product name, colour and logo in place of Pahuna's, on the sign-in page,
-- the app's frame and the browser tab. Like the rest of the identity, only Cynatech sets it (console → client → White label),
-- and only an admin, because it is billed. The logo is the existing property.logo_url (Business details).
-- An offline PC gets it with its next licence renewal (licence_identity), signed like the GSTIN and address.

ALTER TABLE property
  ADD COLUMN white_label boolean NOT NULL DEFAULT false,
  ADD COLUMN brand_name text CHECK (brand_name IS NULL OR length(brand_name) BETWEEN 2 AND 40),
  ADD COLUMN brand_color text CHECK (brand_color IS NULL OR brand_color ~ '^#[0-9A-F]{6}$'),
  ADD CONSTRAINT property_white_label_complete CHECK (NOT white_label OR (brand_name IS NOT NULL AND brand_color IS NOT NULL));

-- The colour's readability (white text on it) is checked by the API with the same rule the console shows; here only the shape.
CREATE FUNCTION pc_set_brand(u platform_user, a jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE p property := pc_property(a->>'id'); v_on boolean := (a->>'on')::boolean;
  v_name text := nullif(btrim(a->>'name'), ''); v_color text := upper(nullif(btrim(a->>'color'), ''));
BEGIN
  IF v_on IS NULL THEN PERFORM pc_fail('bad_request', 'Say whether white label is on.'); END IF;
  IF v_name IS NULL OR length(v_name) NOT BETWEEN 2 AND 40 THEN PERFORM pc_fail('bad_request', 'The product name needs 2 to 40 characters.'); END IF;
  IF v_color IS NULL OR v_color !~ '^#[0-9A-F]{6}$' THEN PERFORM pc_fail('bad_request', 'The colour must look like #1F6FEB.'); END IF;
  IF (p.white_label, p.brand_name, p.brand_color) IS NOT DISTINCT FROM (v_on, v_name, v_color) THEN PERFORM pc_fail('no_change', 'Nothing changed.'); END IF;
  UPDATE property SET white_label = v_on, brand_name = v_name, brand_color = v_color, licence_changed_at = now() WHERE id = p.id;
  PERFORM pc_hotel_audit(p.id, u, CASE WHEN v_on THEN 'white_label.on' ELSE 'white_label.off' END, jsonb_build_object('name', v_name, 'color', v_color));
  RETURN jsonb_build_object('propertyId', p.id, 'on', v_on, 'audit', jsonb_build_object('on', v_on, 'name', v_name, 'color', v_color,
    'before', jsonb_build_object('on', p.white_label, 'name', p.brand_name, 'color', p.brand_color)));
END $$;

-- The client page shows the white label too. The detail itself is unchanged (renamed again, wrapped).
ALTER FUNCTION pc_client(platform_user, jsonb) RENAME TO pc_client_site;
CREATE FUNCTION pc_client(u platform_user, a jsonb) RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT pc_client_site(u, a) || (SELECT jsonb_build_object('whiteLabel', jsonb_build_object('on', white_label, 'name', brand_name, 'color', brand_color))
    FROM property WHERE id = (a->>'id')::uuid)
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
    ('set_on_site', '{admin,sales}'), ('set_brand', '{admin}')
  ) v(a, r) WHERE a = p_action
$$;

-- A renewed licence also carries the logo and the white label, so an offline PC shows them after its next sync.
CREATE OR REPLACE FUNCTION licence_identity(p_property uuid) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT jsonb_build_object('name', name, 'legalName', legal_name, 'address', address, 'city', city, 'gstin', gstin, 'regime', regime,
    'stateCode', state_code, 'invoicePrefix', invoice_prefix, 'logoUrl', logo_url,
    'brand', CASE WHEN white_label THEN jsonb_build_object('name', brand_name, 'color', brand_color) END) FROM property WHERE id = p_property
$$;

GRANT UPDATE (white_label, brand_name, brand_color) ON property TO pahuna_platform;
DO $$ DECLARE f regprocedure; BEGIN
  FOR f IN SELECT p.oid::regprocedure FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
           WHERE n.nspname = 'public' AND p.proname IN ('pc_set_brand', 'pc_client', 'pc_client_site', 'pc_roles', 'licence_identity') LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pahuna_platform', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
  END LOOP;
END $$;
GRANT EXECUTE ON FUNCTION licence_identity(uuid) TO pahuna_app;
