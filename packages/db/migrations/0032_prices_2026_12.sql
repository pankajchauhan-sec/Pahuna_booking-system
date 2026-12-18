-- Prices from 2026-12-18 (D-10, revised): ₹499 Rooms, ₹399 Restaurant, ₹799 Rooms + Restaurant a month, + GST.
-- A year is still 10 months ("2 months free"). The built-in defaults change, and a price already saved in the console
-- (a plan_price row) is moved to the new price too, so the website, the demo and Record payment all show the new list.
-- No row is added: plan_price stays empty where it was (an offline PC's database).

CREATE OR REPLACE FUNCTION pc_prices(u platform_user, a jsonb) RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('plan', plan, 'basis', basis, 'monthlyPaise', monthly_paise, 'yearlyMonths', yearly_months,
    'updatedAt', updated_at, 'updatedBy', updated_by) ORDER BY array_position(ARRAY['rooms', 'rest', 'both'], plan)), '[]')
  FROM (SELECT d.plan, coalesce(pp.basis, 'flat') AS basis, coalesce(pp.monthly_paise, d.paise) AS monthly_paise, coalesce(pp.yearly_months, 10) AS yearly_months,
          pp.updated_at, pp.updated_by
        FROM (VALUES ('rooms', 49900), ('rest', 39900), ('both', 79900)) d(plan, paise) LEFT JOIN plan_price pp ON pp.plan = d.plan) x
$$;

CREATE OR REPLACE FUNCTION site_prices() RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('plan', d.plan, 'basis', coalesce(pp.basis, 'flat'),
    'monthlyPaise', coalesce(pp.monthly_paise, d.paise), 'yearlyMonths', coalesce(pp.yearly_months, 10)) ORDER BY d.o), '[]')
  FROM (VALUES ('rooms', 49900, 1), ('rest', 39900, 2), ('both', 79900, 3)) d(plan, paise, o) LEFT JOIN plan_price pp ON pp.plan = d.plan
$$;

UPDATE plan_price SET basis = 'flat', monthly_paise = CASE plan WHEN 'rooms' THEN 49900 WHEN 'rest' THEN 39900 ELSE 79900 END,
  yearly_months = 10, updated_at = now(), updated_by = 'Prices from 18 Dec 2026';
