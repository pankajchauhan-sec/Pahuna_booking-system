-- Online orders (a paid add-on, D-124). Customers near the restaurant (offices, an IT park, the local area) order from
-- the restaurant's link or QR code: <slug>.cynatech.in/order. The order waits on the restaurant's screen; staff accept
-- it (it becomes a delivery order and goes to the kitchen) or reject it with a reason; then out for delivery → delivered.
-- The customer follows it on a status page, and staff send each update from the restaurant's own WhatsApp, one tap each.
--
-- Where the orders live:
--   cloud hotel     the order page and the restaurant's screens use the same online_order table.
--   offline PC      the order page runs on the cloud (customers can't reach a PC). The PC fetches new orders every
--                   15 seconds over its signed connection and sends back each change of status (apps/offline/orders.ts).
--                   The cloud copy is what the customer's status page shows.
-- Only Cynatech turns the add-on on (console → client → Online orders, admin only); an offline PC gets it with its
-- licence. The owner sets the rest (hours, buildings, delivery charge, which dishes show) and can pause any time.

ALTER TABLE property ADD COLUMN online_orders boolean NOT NULL DEFAULT false;
GRANT UPDATE (online_orders) ON property TO pahuna_platform;

-- The owner's settings: replicated with property_setting, so the cloud's order page knows them for an offline PC too.
ALTER TABLE property_setting
  ADD COLUMN online_open boolean NOT NULL DEFAULT false,
  ADD COLUMN online_outlet_id uuid,
  ADD COLUMN online_min_paise bigint NOT NULL DEFAULT 0 CHECK (online_min_paise BETWEEN 0 AND 1000000),
  ADD COLUMN online_delivery_paise bigint NOT NULL DEFAULT 0 CHECK (online_delivery_paise BETWEEN 0 AND 100000),
  ADD COLUMN online_buildings jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(online_buildings) = 'array' AND jsonb_array_length(online_buildings) <= 60),
  ADD COLUMN online_from text NOT NULL DEFAULT '10:00' CHECK (online_from ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  ADD COLUMN online_to text NOT NULL DEFAULT '23:00' CHECK (online_to ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  ADD COLUMN online_whatsapp text NOT NULL DEFAULT '' CHECK (online_whatsapp = '' OR online_whatsapp ~ '^[6-9][0-9]{9}$'),
  ADD COLUMN online_note text NOT NULL DEFAULT '' CHECK (length(online_note) <= 200);
GRANT UPDATE (online_open, online_outlet_id, online_min_paise, online_delivery_paise, online_buildings, online_from, online_to, online_whatsapp, online_note)
  ON property_setting TO pahuna_app;

-- A dish can stay off the online menu (a dish that doesn't travel well) and still be sold at the counter.
ALTER TABLE menu_item ADD COLUMN online boolean NOT NULL DEFAULT true;
GRANT UPDATE (online) ON menu_item TO pahuna_app;

CREATE TABLE online_order (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  property_id    uuid NOT NULL REFERENCES property(id),
  ref            int NOT NULL,
  name           text NOT NULL CHECK (length(name) BETWEEN 2 AND 60),
  phone          text NOT NULL CHECK (phone ~ '^[6-9][0-9]{9}$'),
  company        text NOT NULL CHECK (length(company) BETWEEN 2 AND 80),
  building       text NOT NULL CHECK (length(building) BETWEEN 2 AND 60),
  floor          text NOT NULL DEFAULT '' CHECK (length(floor) <= 30),
  wanted         text NOT NULL CHECK (wanted = 'asap' OR wanted ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  note           text NOT NULL DEFAULT '' CHECK (length(note) <= 160),
  pay            text NOT NULL CHECK (pay IN ('cash', 'upi')),
  items          jsonb NOT NULL CHECK (jsonb_typeof(items) = 'array' AND jsonb_array_length(items) BETWEEN 1 AND 30),
  subtotal_paise bigint NOT NULL CHECK (subtotal_paise > 0),
  delivery_paise bigint NOT NULL DEFAULT 0 CHECK (delivery_paise >= 0),
  total_paise    bigint NOT NULL CHECK (total_paise = subtotal_paise + delivery_paise),
  status         text NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'accepted', 'rejected', 'out', 'delivered', 'cancelled')),
  eta_min        int CHECK (eta_min BETWEEN 5 AND 180),
  reason         text CHECK (length(reason) <= 120),
  -- The customer's status page: a long random secret in the link, the only way to see the order without signing in.
  token          text NOT NULL UNIQUE CHECK (token ~ '^[A-Za-z0-9_-]{24,64}$'),
  -- The delivery order it became (on the side that runs the restaurant: the cloud hotel, or the PC).
  pos_order_id   uuid,
  ip             text,
  created_at     timestamptz NOT NULL DEFAULT now(),
  decided_at     timestamptz,
  out_at         timestamptz,
  delivered_at   timestamptz,
  updated_at     timestamptz NOT NULL DEFAULT now(),
  -- Cloud, offline hotel: when the PC took it. PC: a change the cloud hasn't heard about yet.
  pulled_at      timestamptz,
  relay_due      boolean NOT NULL DEFAULT false,
  UNIQUE (property_id, id),
  CHECK (status <> 'rejected' OR reason IS NOT NULL),
  FOREIGN KEY (property_id, pos_order_id) REFERENCES pos_order (property_id, id)
);
-- Order numbers for online orders run per restaurant: #1, #2, … (their own counter).
ALTER TABLE property_counter DROP CONSTRAINT property_counter_name_check;
ALTER TABLE property_counter ADD CONSTRAINT property_counter_name_check CHECK (name ~ '^(booking|online|order:[0-9a-f-]{36}|kot:[0-9a-f-]{36}:[0-9]{4}-[0-9]{2}-[0-9]{2})$');

CREATE INDEX online_order_open ON online_order (property_id, created_at) WHERE status IN ('new', 'accepted', 'out');
CREATE INDEX online_order_phone ON online_order (property_id, phone, created_at);
CREATE INDEX online_order_pull ON online_order (property_id) WHERE pulled_at IS NULL;
CREATE UNIQUE INDEX online_order_one_pos ON online_order (pos_order_id) WHERE pos_order_id IS NOT NULL;

-- Cloud: when each offline PC last fetched orders (silent too long → the order page says closed), and on both sides
-- the public address of the order page (the PC learns it from the cloud, for the QR poster and the WhatsApp links).
CREATE TABLE online_relay (
  property_id uuid PRIMARY KEY REFERENCES property(id),
  seen_at     timestamptz,
  order_url   text CHECK (order_url ~ '^https?://' AND length(order_url) <= 200)
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['online_order', 'online_relay'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant ON %I USING (property_id = current_property_id()) WITH CHECK (property_id = current_property_id())', t);
  END LOOP;
END $$;
GRANT SELECT, INSERT ON online_order, online_relay TO pahuna_app;
GRANT UPDATE (status, eta_min, reason, pos_order_id, decided_at, out_at, delivered_at, updated_at, pulled_at, relay_due) ON online_order TO pahuna_app;
GRANT UPDATE (seen_at, order_url) ON online_relay TO pahuna_app;

-- Every change of status is stamped; on the PC it is also marked for the cloud (relay_due), except when the change
-- came from the cloud itself (the relay sets pahuna.relay_in).
CREATE FUNCTION online_order_touch() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.status, NEW.eta_min, NEW.reason) IS DISTINCT FROM (OLD.status, OLD.eta_min, OLD.reason) THEN
    NEW.updated_at := now();
    IF coalesce(current_setting('pahuna.track_changes', true), 'off') = 'on' AND coalesce(current_setting('pahuna.relay_in', true), '') <> 'on' THEN
      NEW.relay_due := true;
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER online_order_touch BEFORE UPDATE ON online_order FOR EACH ROW EXECUTE FUNCTION online_order_touch();

-- The delivery order moves on (out for delivery, delivered, cancelled) on the restaurant's screen: the online order
-- follows, so the customer's page and the WhatsApp buttons are always right.
CREATE FUNCTION online_follow_pos() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status = 'cancelled' AND OLD.status IS DISTINCT FROM 'cancelled' THEN
    UPDATE online_order SET status = 'cancelled', reason = coalesce(reason, 'Cancelled by the restaurant')
      WHERE pos_order_id = NEW.id AND status IN ('accepted', 'out');
  ELSIF NEW.delivery_status IS DISTINCT FROM OLD.delivery_status AND NEW.delivery_status IN ('out', 'delivered') THEN
    UPDATE online_order SET status = NEW.delivery_status,
      out_at = CASE WHEN NEW.delivery_status = 'out' THEN now() ELSE coalesce(out_at, now()) END,
      delivered_at = CASE WHEN NEW.delivery_status = 'delivered' THEN now() ELSE delivered_at END
      WHERE pos_order_id = NEW.id AND status IN ('accepted', 'out');
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER online_follow_pos AFTER UPDATE OF status, delivery_status ON pos_order FOR EACH ROW EXECUTE FUNCTION online_follow_pos();

-- ---------------------------------------------------------------- Cynatech's console
CREATE FUNCTION pc_set_online_orders(u platform_user, a jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE p property := pc_property(a->>'id'); v_on boolean := (a->>'on')::boolean;
BEGIN
  IF v_on IS NULL THEN PERFORM pc_fail('bad_request', 'Say whether online orders are on.'); END IF;
  IF p.online_orders = v_on THEN PERFORM pc_fail('no_change', 'Nothing changed.'); END IF;
  UPDATE property SET online_orders = v_on, licence_changed_at = now() WHERE id = p.id;
  PERFORM pc_hotel_audit(p.id, u, CASE WHEN v_on THEN 'online_orders.on' ELSE 'online_orders.off' END, '{}'::jsonb);
  RETURN jsonb_build_object('propertyId', p.id, 'on', v_on, 'audit', jsonb_build_object('on', v_on));
END $$;

ALTER FUNCTION pc_client(platform_user, jsonb) RENAME TO pc_client_wl;
CREATE FUNCTION pc_client(u platform_user, a jsonb) RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT pc_client_wl(u, a) || (SELECT jsonb_build_object('onlineOrders', jsonb_build_object('on', online_orders,
      'lastFetch', (SELECT seen_at FROM online_relay r WHERE r.property_id = property.id))) FROM property WHERE id = (a->>'id')::uuid)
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
    ('offer_update', '{admin}'), ('withdraw_update', '{admin}'), ('set_online_orders', '{admin}')
  ) v(a, r) WHERE a = p_action
$$;

-- A renewed licence carries the add-on too, so an offline PC turns online orders on or off after its next sync.
CREATE OR REPLACE FUNCTION licence_identity(p_property uuid) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT jsonb_build_object('name', name, 'legalName', legal_name, 'address', address, 'city', city, 'gstin', gstin, 'regime', regime,
    'stateCode', state_code, 'invoicePrefix', invoice_prefix, 'logoUrl', logo_url,
    'brand', CASE WHEN white_label THEN jsonb_build_object('name', brand_name, 'color', brand_color) END,
    'onlineOrders', online_orders) FROM property WHERE id = p_property
$$;

DO $$ DECLARE f regprocedure; BEGIN
  FOR f IN SELECT p.oid::regprocedure FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
           WHERE n.nspname = 'public' AND p.proname IN ('pc_set_online_orders', 'pc_client', 'pc_client_wl', 'pc_roles', 'licence_identity') LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pahuna_platform', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
  END LOOP;
END $$;
GRANT EXECUTE ON FUNCTION licence_identity(uuid) TO pahuna_app;
GRANT SELECT ON online_relay TO pahuna_platform;
