-- 0013 Restaurant: menu, tables, orders, KOTs, kitchen display, bills, printing (S5, 2026-11-08).
--
-- An order belongs to an outlet (the restaurant, room service…). Lines go to the kitchen as KOTs, one per station
-- (tandoor, kitchen, bar), numbered per outlet per business day. A line already sent can only be cancelled with a
-- reason (leak reports, S6). The bill is a GST invoice from the outlet's own series, or the order is posted to a
-- guest's room folio and billed at checkout. Printing: network printers directly (offline PC), or through a Hub on
-- the hotel's network (cloud hotels); every slip is a print job, so reprints are counted.

-- ---------------------------------------------------------------- set-up
CREATE TABLE printer (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  property_id uuid NOT NULL REFERENCES property(id),
  name        text NOT NULL CHECK (length(name) BETWEEN 2 AND 60),
  kind        text NOT NULL CHECK (kind IN ('network', 'hub', 'browser')),
  address     text NOT NULL DEFAULT '' CHECK (address = '' OR address ~ '^([0-9]{1,3}\.){3}[0-9]{1,3}(:[0-9]{2,5})?$'),
  width       int NOT NULL DEFAULT 80 CHECK (width IN (58, 80)),
  active      boolean NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (property_id, id)
);

CREATE TABLE outlet (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  property_id     uuid NOT NULL REFERENCES property(id),
  name_en         text NOT NULL CHECK (length(name_en) BETWEEN 2 AND 60),
  name_hi         text NOT NULL DEFAULT '' CHECK (length(name_hi) <= 60),
  prefix          text NOT NULL CHECK (prefix ~ '^[A-Z]{1,5}$'),
  bill_printer_id uuid,
  active          boolean NOT NULL DEFAULT true,
  created_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (property_id, id),
  UNIQUE (property_id, prefix),
  FOREIGN KEY (property_id, bill_printer_id) REFERENCES printer (property_id, id)
);

CREATE TABLE station (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  property_id  uuid NOT NULL REFERENCES property(id),
  name_en      text NOT NULL CHECK (length(name_en) BETWEEN 2 AND 60),
  name_hi      text NOT NULL DEFAULT '' CHECK (length(name_hi) <= 60),
  printer_id   uuid,
  kot_language text NOT NULL DEFAULT 'en' CHECK (kot_language IN ('en', 'hi')),
  active       boolean NOT NULL DEFAULT true,
  UNIQUE (property_id, id),
  FOREIGN KEY (property_id, printer_id) REFERENCES printer (property_id, id)
);

CREATE TABLE menu_category (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  property_id uuid NOT NULL REFERENCES property(id),
  outlet_id   uuid NOT NULL,
  name_en     text NOT NULL CHECK (length(name_en) BETWEEN 2 AND 60),
  name_hi     text NOT NULL DEFAULT '' CHECK (length(name_hi) <= 60),
  sort        int NOT NULL DEFAULT 0,
  active      boolean NOT NULL DEFAULT true,
  UNIQUE (property_id, id),
  FOREIGN KEY (property_id, outlet_id) REFERENCES outlet (property_id, id)
);

CREATE TABLE menu_item (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  property_id uuid NOT NULL REFERENCES property(id),
  category_id uuid NOT NULL,
  station_id  uuid NOT NULL,
  name_en     text NOT NULL CHECK (length(name_en) BETWEEN 2 AND 60),
  name_hi     text NOT NULL DEFAULT '' CHECK (length(name_hi) <= 60),
  short_code  text NOT NULL DEFAULT '' CHECK (short_code ~ '^[A-Z0-9]{0,6}$'),
  price_paise bigint NOT NULL CHECK (price_paise BETWEEN 100 AND 10000000),
  veg         boolean NOT NULL,
  notes       jsonb NOT NULL DEFAULT '[]',          -- quick notes [{en, hi, pricePaise}]
  available   boolean NOT NULL DEFAULT true,       -- false: out of stock today (greyed out on every phone)
  sort        int NOT NULL DEFAULT 0,
  active      boolean NOT NULL DEFAULT true,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (property_id, id),
  FOREIGN KEY (property_id, category_id) REFERENCES menu_category (property_id, id),
  FOREIGN KEY (property_id, station_id) REFERENCES station (property_id, id)
);

CREATE TABLE dining_table (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  property_id uuid NOT NULL REFERENCES property(id),
  outlet_id   uuid NOT NULL,
  name        text NOT NULL CHECK (length(name) BETWEEN 1 AND 12),
  area        text NOT NULL DEFAULT '' CHECK (length(area) <= 30),
  seats       int NOT NULL DEFAULT 4 CHECK (seats BETWEEN 1 AND 30),
  sort        int NOT NULL DEFAULT 0,
  active      boolean NOT NULL DEFAULT true,
  UNIQUE (property_id, id),
  FOREIGN KEY (property_id, outlet_id) REFERENCES outlet (property_id, id)
);
CREATE UNIQUE INDEX dining_table_name ON dining_table (outlet_id, lower(name)) WHERE active;

-- ---------------------------------------------------------------- orders and KOTs
CREATE TABLE pos_order (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  property_id   uuid NOT NULL REFERENCES property(id),
  outlet_id     uuid NOT NULL,
  ref           int NOT NULL,
  business_date date NOT NULL,
  kind          text NOT NULL CHECK (kind IN ('dine_in', 'takeaway', 'room_service')),
  table_id      uuid,
  stay_id       uuid,
  covers        int NOT NULL DEFAULT 2 CHECK (covers BETWEEN 1 AND 60),
  guest_name    text NOT NULL DEFAULT '' CHECK (length(guest_name) <= 60),
  phone         text NOT NULL DEFAULT '' CHECK (length(phone) <= 15),
  status        text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'billed', 'settled', 'posted_to_room', 'cancelled', 'merged')),
  merged_into   uuid,
  document_id   uuid,
  opened_by     uuid NOT NULL,
  opened_at     timestamptz NOT NULL DEFAULT now(),
  closed_at     timestamptz,
  UNIQUE (property_id, id),
  UNIQUE (property_id, outlet_id, ref),
  CHECK (kind <> 'dine_in' OR table_id IS NOT NULL),
  CHECK (kind <> 'room_service' OR stay_id IS NOT NULL),
  FOREIGN KEY (property_id, outlet_id) REFERENCES outlet (property_id, id),
  FOREIGN KEY (property_id, table_id) REFERENCES dining_table (property_id, id),
  FOREIGN KEY (property_id, stay_id) REFERENCES stay (property_id, id),
  FOREIGN KEY (property_id, opened_by) REFERENCES app_user (property_id, id)
);
-- One running order per table: two captains can't open the same table twice.
CREATE UNIQUE INDEX pos_order_one_per_table ON pos_order (table_id) WHERE status = 'open';
CREATE INDEX pos_order_open ON pos_order (property_id, status) WHERE status IN ('open', 'billed');

CREATE TABLE kot (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  property_id   uuid NOT NULL REFERENCES property(id),
  order_id      uuid NOT NULL,
  station_id    uuid NOT NULL,
  number        int NOT NULL,
  business_date date NOT NULL,
  status        text NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'preparing', 'ready', 'served')),
  created_by    uuid NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  ready_at      timestamptz,
  served_at     timestamptz,
  print_count   int NOT NULL DEFAULT 0,
  UNIQUE (property_id, id),
  FOREIGN KEY (property_id, order_id) REFERENCES pos_order (property_id, id),
  FOREIGN KEY (property_id, station_id) REFERENCES station (property_id, id),
  FOREIGN KEY (property_id, created_by) REFERENCES app_user (property_id, id)
);
CREATE INDEX kot_open ON kot (property_id, station_id) WHERE status <> 'served';

CREATE TABLE pos_line (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  property_id   uuid NOT NULL REFERENCES property(id),
  order_id      uuid NOT NULL,
  item_id       uuid NOT NULL,
  station_id    uuid NOT NULL,
  name_en       text NOT NULL,
  name_hi       text NOT NULL DEFAULT '',
  qty           int NOT NULL CHECK (qty BETWEEN 1 AND 99),
  unit_paise    bigint NOT NULL CHECK (unit_paise >= 0),
  notes         jsonb NOT NULL DEFAULT '[]',
  text          text NOT NULL DEFAULT '' CHECK (length(text) <= 80),
  kot_id        uuid,
  cancelled_at  timestamptz,
  cancelled_by  uuid,
  cancel_reason text,
  created_by    uuid NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (property_id, id),
  CHECK ((cancelled_at IS NULL) = (cancelled_by IS NULL)),
  CHECK (cancelled_at IS NULL OR kot_id IS NULL OR cancel_reason IS NOT NULL),
  FOREIGN KEY (property_id, order_id) REFERENCES pos_order (property_id, id),
  FOREIGN KEY (property_id, item_id) REFERENCES menu_item (property_id, id),
  FOREIGN KEY (property_id, kot_id) REFERENCES kot (property_id, id),
  FOREIGN KEY (property_id, created_by) REFERENCES app_user (property_id, id)
);
CREATE INDEX pos_line_order ON pos_line (order_id);

-- How a bill was paid (split across modes when the guest wants). Append-only.
CREATE TABLE pos_payment (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  property_id  uuid NOT NULL REFERENCES property(id),
  order_id     uuid NOT NULL,
  mode         text NOT NULL CHECK (mode IN ('cash', 'upi', 'card')),
  amount_paise bigint NOT NULL CHECK (amount_paise > 0),
  created_by   uuid NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (property_id, order_id) REFERENCES pos_order (property_id, id),
  FOREIGN KEY (property_id, created_by) REFERENCES app_user (property_id, id)
);
CREATE TRIGGER pos_payment_append_only BEFORE UPDATE OR DELETE ON pos_payment FOR EACH ROW EXECUTE FUNCTION append_only();

-- ---------------------------------------------------------------- printing
CREATE TABLE hub_device (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  property_id  uuid NOT NULL REFERENCES property(id),
  name         text NOT NULL CHECK (length(name) BETWEEN 2 AND 60),
  token_hash   bytea NOT NULL UNIQUE,
  created_by   uuid NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz,
  revoked_at   timestamptz,
  FOREIGN KEY (property_id, created_by) REFERENCES app_user (property_id, id)
);

CREATE TABLE print_job (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  property_id uuid NOT NULL REFERENCES property(id),
  printer_id  uuid NOT NULL,
  kind        text NOT NULL CHECK (kind IN ('kot', 'bill', 'test')),
  ref_id      uuid,
  bytes       bytea NOT NULL,
  status      text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'printing', 'printed', 'failed')),
  attempts    int NOT NULL DEFAULT 0,
  error       text,
  created_by  uuid,
  created_at  timestamptz NOT NULL DEFAULT now(),
  printed_at  timestamptz,
  FOREIGN KEY (property_id, printer_id) REFERENCES printer (property_id, id)
);
CREATE INDEX print_job_queue ON print_job (property_id, created_at) WHERE status IN ('queued', 'printing');

-- ---------------------------------------------------------------- bills: an invoice series per outlet; post to room
ALTER TABLE doc_series ADD COLUMN series text NOT NULL DEFAULT 'rooms';
ALTER TABLE doc_series DROP CONSTRAINT doc_series_pkey;
ALTER TABLE doc_series ADD PRIMARY KEY (property_id, series, doc_type, fy);
ALTER TABLE document ADD COLUMN series text NOT NULL DEFAULT 'rooms';
ALTER TABLE document ADD COLUMN pos_order_id uuid;
ALTER TABLE document ALTER COLUMN folio_id DROP NOT NULL;
ALTER TABLE document DROP CONSTRAINT document_property_id_doc_type_fy_seq_key;
ALTER TABLE document ADD CONSTRAINT document_series_seq UNIQUE (property_id, series, doc_type, fy, seq);
ALTER TABLE document ADD CONSTRAINT document_has_source CHECK (folio_id IS NOT NULL OR pos_order_id IS NOT NULL);
ALTER TABLE document ADD FOREIGN KEY (property_id, pos_order_id) REFERENCES pos_order (property_id, id);
ALTER TABLE folio_line DROP CONSTRAINT folio_line_source_check;
ALTER TABLE folio_line ADD CONSTRAINT folio_line_source_check CHECK (source IN ('check_in', 'desk', 'checkout', 'night_audit', 'pos'));
ALTER TABLE folio_line ADD COLUMN pos_order_id uuid;
ALTER TABLE property_counter DROP CONSTRAINT property_counter_name_check;
ALTER TABLE property_counter ADD CONSTRAINT property_counter_name_check CHECK (name ~ '^(booking|order:[0-9a-f-]{36}|kot:[0-9a-f-]{36}:[0-9]{4}-[0-9]{2}-[0-9]{2})$');

-- ---------------------------------------------------------------- tenancy, grants, sync
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['printer', 'outlet', 'station', 'menu_category', 'menu_item', 'dining_table', 'pos_order', 'kot', 'pos_line', 'pos_payment', 'hub_device', 'print_job'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant ON %I USING (property_id = current_property_id()) WITH CHECK (property_id = current_property_id())', t);
  END LOOP;
  FOREACH t IN ARRAY ARRAY['outlet', 'station', 'menu_category', 'menu_item', 'dining_table', 'pos_order', 'kot', 'pos_line', 'pos_payment'] LOOP
    EXECUTE format('CREATE TRIGGER %I AFTER INSERT OR UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION track_change()', t || '_sync', t);
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE (name, kind, address, width, active) ON printer TO pahuna_app;
GRANT SELECT, INSERT, UPDATE (name_en, name_hi, prefix, bill_printer_id, active) ON outlet TO pahuna_app;
GRANT SELECT, INSERT, UPDATE (name_en, name_hi, printer_id, kot_language, active) ON station TO pahuna_app;
GRANT SELECT, INSERT, UPDATE (name_en, name_hi, sort, active) ON menu_category TO pahuna_app;
GRANT SELECT, INSERT, UPDATE (category_id, station_id, name_en, name_hi, short_code, price_paise, veg, notes, available, sort, active, updated_at) ON menu_item TO pahuna_app;
GRANT SELECT, INSERT, UPDATE (name, area, seats, sort, active) ON dining_table TO pahuna_app;
GRANT SELECT, INSERT, UPDATE (table_id, stay_id, covers, guest_name, phone, status, merged_into, document_id, closed_at) ON pos_order TO pahuna_app;
GRANT SELECT, INSERT, UPDATE (order_id, status, ready_at, served_at, print_count) ON kot TO pahuna_app;
GRANT SELECT, INSERT, UPDATE (order_id, kot_id, cancelled_at, cancelled_by, cancel_reason) ON pos_line TO pahuna_app;
GRANT SELECT, INSERT ON pos_payment TO pahuna_app;
GRANT SELECT, INSERT, UPDATE (last_seen_at, revoked_at) ON hub_device TO pahuna_app;
GRANT SELECT, INSERT, UPDATE (status, attempts, error, printed_at) ON print_job TO pahuna_app;
