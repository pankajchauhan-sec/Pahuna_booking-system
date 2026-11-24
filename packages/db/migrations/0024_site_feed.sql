-- The product website (pahuna.cynatech.in) and its demo read two things from the cloud, so the console is the one place
-- to change them:
--   site_prices()   the plans' prices, as set in the console's Plans & pricing (D-10 / D-90);
--   site_clients()  the clients Cynatech chose to show on the website, with the client's OK (name, town, logo).
-- Both are public, read-only, and carry nothing else: no owner, no phone, no GSTIN, no dates.

-- ---------------------------------------------------------------- prices: the built-in defaults are now D-10's
-- (₹699 Rooms, ₹799 Restaurant, ₹1,099 Rooms + Restaurant a month; a year is 10 months: "2 months free").
-- A price edited in the console (a plan_price row) still wins.
CREATE OR REPLACE FUNCTION pc_prices(u platform_user, a jsonb) RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('plan', plan, 'basis', basis, 'monthlyPaise', monthly_paise, 'yearlyMonths', yearly_months,
    'updatedAt', updated_at, 'updatedBy', updated_by) ORDER BY array_position(ARRAY['rooms', 'rest', 'both'], plan)), '[]')
  FROM (SELECT d.plan, coalesce(pp.basis, 'flat') AS basis, coalesce(pp.monthly_paise, d.paise) AS monthly_paise, coalesce(pp.yearly_months, 10) AS yearly_months,
          pp.updated_at, pp.updated_by
        FROM (VALUES ('rooms', 69900), ('rest', 79900), ('both', 109900)) d(plan, paise) LEFT JOIN plan_price pp ON pp.plan = d.plan) x
$$;

-- ---------------------------------------------------------------- clients shown on the website
ALTER TABLE property ADD COLUMN show_on_site boolean NOT NULL DEFAULT false;

CREATE FUNCTION pc_set_on_site(u platform_user, a jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE p property := pc_property(a->>'id'); v boolean := (a->>'show')::boolean;
BEGIN
  IF v IS NULL THEN PERFORM pc_fail('bad_request', 'Say whether to show the client.'); END IF;
  IF p.show_on_site = v THEN PERFORM pc_fail('no_change', CASE WHEN v THEN 'The client is already on the website.' ELSE 'The client is not on the website.' END); END IF;
  UPDATE property SET show_on_site = v WHERE id = p.id;
  PERFORM pc_hotel_audit(p.id, u, CASE WHEN v THEN 'website.shown' ELSE 'website.hidden' END, '{}');
  RETURN jsonb_build_object('propertyId', p.id, 'show', v, 'audit', jsonb_build_object('show', v));
END $$;

-- The client page also says whether the client is on the website. The detail itself is unchanged (renamed, wrapped).
ALTER FUNCTION pc_client(platform_user, jsonb) RENAME TO pc_client_detail;
CREATE FUNCTION pc_client(u platform_user, a jsonb) RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT pc_client_detail(u, a) || jsonb_build_object('onSite', (SELECT show_on_site FROM property WHERE id = (a->>'id')::uuid))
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
    ('set_on_site', '{admin,sales}')
  ) v(a, r) WHERE a = p_action
$$;

-- ---------------------------------------------------------------- the public feeds (the API's role may only call these)
CREATE FUNCTION site_prices() RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('plan', d.plan, 'basis', coalesce(pp.basis, 'flat'),
    'monthlyPaise', coalesce(pp.monthly_paise, d.paise), 'yearlyMonths', coalesce(pp.yearly_months, 10)) ORDER BY d.o), '[]')
  FROM (VALUES ('rooms', 69900, 1), ('rest', 79900, 2), ('both', 109900, 3)) d(plan, paise, o) LEFT JOIN plan_price pp ON pp.plan = d.plan
$$;

-- Only clients that are using Pahuna now (a trial or a paid period that hasn't ended), oldest first. A logo only when it is an https address: the
-- website is https and must not load anything over plain http.
CREATE FUNCTION site_clients() RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('name', name, 'city', city, 'logo', CASE WHEN logo_url ~ '^https://' THEN logo_url END) ORDER BY created_at, name), '[]')
  FROM (SELECT name, city, logo_url, created_at FROM property WHERE show_on_site
          AND (status = 'trial' AND trial_ends_at > now() OR status = 'active' AND (valid_until IS NULL OR valid_until > now())) ORDER BY created_at, name LIMIT 60) p
$$;

GRANT UPDATE (show_on_site) ON property TO pahuna_platform;
DO $$ DECLARE f regprocedure; BEGIN
  FOR f IN SELECT p.oid::regprocedure FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
           WHERE n.nspname = 'public' AND p.proname IN ('pc_prices', 'pc_set_on_site', 'pc_client', 'pc_client_detail', 'pc_roles', 'site_prices', 'site_clients') LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pahuna_platform', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
  END LOOP;
END $$;
GRANT EXECUTE ON FUNCTION site_prices(), site_clients() TO pahuna_app;
