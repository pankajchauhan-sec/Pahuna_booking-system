-- 0006 Front desk (S1): rooms and rates, guests and masked ID proof, stays, folios, invoices.
-- Money rules live in the database too, so no bug in the app can break them:
--   a room can't hold two guests (exclusion constraint), a night is charged once, folio lines and issued invoices
--   can't be changed or deleted, and invoice numbers have no gaps.
-- Foreign keys between tenant tables include property_id: a key check ignores row-level security, so a plain
-- foreign key would let one hotel point at another hotel's row.

CREATE EXTENSION IF NOT EXISTS btree_gist;

-- Identity facts printed on invoices (set by Cynatech, like the rest of the property row).
ALTER TABLE property ADD COLUMN phone text NOT NULL DEFAULT '';
-- Restaurant GST at 18% applies to "specified premises" (a room above ₹7,500 a day in the previous FY). Set per FY with the CA.
ALTER TABLE property ADD COLUMN specified_premises boolean NOT NULL DEFAULT false;

ALTER TABLE app_user ADD CONSTRAINT app_user_property_uq UNIQUE (property_id, id);

-- Day-to-day settings the owner changes (identity stays with Cynatech).
CREATE TABLE property_setting (
  property_id   uuid PRIMARY KEY REFERENCES property(id),
  upi_vpa       text CHECK (upi_vpa IS NULL OR (upi_vpa ~ '^[a-zA-Z0-9._-]{2,}@[a-zA-Z]{2,64}$' AND length(upi_vpa) <= 320)),
  checkout_time time NOT NULL DEFAULT '11:00',
  updated_at    timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------- rooms and rates
CREATE TABLE room_type (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  property_id uuid NOT NULL REFERENCES property(id),
  name_en     text NOT NULL CHECK (length(name_en) BETWEEN 2 AND 40),
  name_hi     text NOT NULL DEFAULT '' CHECK (length(name_hi) <= 40),
  max_guests  int NOT NULL CHECK (max_guests BETWEEN 1 AND 12),
  -- Price a night before GST, per meal plan. Seasonal and date-wise prices arrive with rate plans (S2/S3).
  rate_ep     bigint NOT NULL CHECK (rate_ep > 0),
  rate_cp     bigint CHECK (rate_cp > 0),
  rate_map    bigint CHECK (rate_map > 0),
  sort        int NOT NULL DEFAULT 0,
  active      boolean NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (property_id, id)
);
CREATE UNIQUE INDEX room_type_name_uq ON room_type (property_id, lower(name_en)) WHERE active;

CREATE TABLE room (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  property_id  uuid NOT NULL REFERENCES property(id),
  room_type_id uuid NOT NULL,
  number       text NOT NULL CHECK (number ~ '^[A-Z]{0,2}[0-9]{1,4}[A-Z]?$'),
  floor        text NOT NULL DEFAULT '' CHECK (length(floor) <= 12),
  hk_status    text NOT NULL DEFAULT 'clean' CHECK (hk_status IN ('clean', 'dirty')),
  ooo_reason   text CHECK (ooo_reason IS NULL OR length(ooo_reason) BETWEEN 3 AND 120),
  active       boolean NOT NULL DEFAULT true,
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (property_id, id),
  FOREIGN KEY (property_id, room_type_id) REFERENCES room_type (property_id, id)
);
CREATE UNIQUE INDEX room_number_uq ON room (property_id, number) WHERE active;

-- ---------------------------------------------------------------- guests and ID proof
CREATE TABLE guest (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  property_id uuid NOT NULL REFERENCES property(id),
  name        text NOT NULL CHECK (length(name) BETWEEN 2 AND 80),
  phone       text CHECK (phone ~ '^[6-9][0-9]{9}$'),
  city        text NOT NULL DEFAULT '' CHECK (length(city) <= 60),
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (property_id, id)
);
CREATE INDEX guest_phone_idx ON guest (property_id, phone);

-- Only the masked number is ever stored (XXXX XXXX 1234). The check makes a full number impossible to save.
CREATE TABLE id_document (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  property_id   uuid NOT NULL REFERENCES property(id),
  guest_id      uuid NOT NULL,
  doc_type      text NOT NULL CHECK (doc_type IN ('aadhaar', 'passport', 'driving_licence', 'voter_id')),
  masked_number text NOT NULL CHECK (masked_number ~ '^X[X ]*[A-Z0-9]{4}$' AND (doc_type <> 'aadhaar' OR masked_number ~ '^XXXX XXXX [0-9]{4}$')),
  verified      boolean NOT NULL DEFAULT false, -- Aadhaar: checksum passed on the check-in screen (QR signature in S3)
  verifier      text NOT NULL DEFAULT 'typed' CHECK (verifier IN ('typed', 'qr')),
  created_by    uuid NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (property_id, guest_id) REFERENCES guest (property_id, id),
  FOREIGN KEY (property_id, created_by) REFERENCES app_user (property_id, id)
);

CREATE TABLE consent (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  property_id  uuid NOT NULL REFERENCES property(id),
  guest_id     uuid NOT NULL,
  purpose      text NOT NULL CHECK (purpose IN ('registration', 'marketing')),
  granted      boolean NOT NULL,
  text_version text NOT NULL,
  method       text NOT NULL CHECK (method IN ('staff_attested')),
  recorded_by  uuid NOT NULL,
  at           timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (property_id, guest_id) REFERENCES guest (property_id, id),
  FOREIGN KEY (property_id, recorded_by) REFERENCES app_user (property_id, id)
);

-- ---------------------------------------------------------------- bookings and stays
CREATE TABLE booking (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  property_id uuid NOT NULL REFERENCES property(id),
  guest_id    uuid NOT NULL,
  source      text NOT NULL CHECK (source IN ('walk_in', 'phone', 'website', 'ota', 'corporate')),
  status      text NOT NULL CHECK (status IN ('confirmed', 'in_house', 'checked_out', 'cancelled', 'no_show')),
  created_by  uuid NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (property_id, id),
  FOREIGN KEY (property_id, guest_id) REFERENCES guest (property_id, id),
  FOREIGN KEY (property_id, created_by) REFERENCES app_user (property_id, id)
);

CREATE TABLE stay (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  property_id    uuid NOT NULL REFERENCES property(id),
  booking_id     uuid NOT NULL,
  room_id        uuid NOT NULL,
  room_type_id   uuid NOT NULL,
  arrival        date NOT NULL,
  departure      date NOT NULL CHECK (departure > arrival),
  nights         daterange GENERATED ALWAYS AS (daterange(arrival, departure)) STORED,
  status         text NOT NULL CHECK (status IN ('confirmed', 'in_house', 'checked_out', 'cancelled')),
  plan           text NOT NULL CHECK (plan IN ('EP', 'CP', 'MAP')),
  rate_paise     bigint NOT NULL CHECK (rate_paise > 0),
  adults         int NOT NULL CHECK (adults BETWEEN 1 AND 12),
  children       int NOT NULL DEFAULT 0 CHECK (children BETWEEN 0 AND 12),
  checked_in_at  timestamptz,
  checked_in_by  uuid,
  checked_out_at timestamptz,
  checked_out_by uuid,
  UNIQUE (property_id, id),
  FOREIGN KEY (property_id, booking_id) REFERENCES booking (property_id, id),
  FOREIGN KEY (property_id, room_id) REFERENCES room (property_id, id),
  FOREIGN KEY (property_id, room_type_id) REFERENCES room_type (property_id, id),
  CHECK ((status IN ('in_house', 'checked_out')) = (checked_in_at IS NOT NULL)),
  CHECK ((status = 'checked_out') = (checked_out_at IS NOT NULL)),
  -- No room is ever sold twice for the same night.
  CONSTRAINT stay_no_double_booking EXCLUDE USING gist (property_id WITH =, room_id WITH =, nights WITH &&) WHERE (status IN ('confirmed', 'in_house'))
);
-- A guest who stays past the planned date still holds the room until checkout.
CREATE UNIQUE INDEX stay_one_in_house_per_room ON stay (room_id) WHERE status = 'in_house';
CREATE INDEX stay_status_idx ON stay (property_id, status);

-- ---------------------------------------------------------------- folios: append-only money lines
CREATE TABLE folio (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  property_id uuid NOT NULL REFERENCES property(id),
  booking_id  uuid NOT NULL,
  label       text NOT NULL DEFAULT 'Guest',
  status      text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  created_at  timestamptz NOT NULL DEFAULT now(),
  closed_at   timestamptz,
  UNIQUE (property_id, id),
  FOREIGN KEY (property_id, booking_id) REFERENCES booking (property_id, id),
  CHECK ((status = 'closed') = (closed_at IS NOT NULL))
);

CREATE TABLE folio_line (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  property_id   uuid NOT NULL REFERENCES property(id),
  folio_id      uuid NOT NULL,
  stay_id       uuid,
  kind          text NOT NULL CHECK (kind IN ('charge', 'payment', 'refund', 'reversal')),
  charge_code   text CHECK (charge_code IN ('ROOM', 'ROOM_CP', 'ROOM_MAP', 'EXTRA_BED', 'FNB', 'FNB_ROOMSVC', 'LAUNDRY', 'LIQUOR')),
  description   text NOT NULL CHECK (length(description) BETWEEN 1 AND 120),
  business_date date NOT NULL,
  quantity      int NOT NULL DEFAULT 1 CHECK (quantity BETWEEN 1 AND 99),
  unit_paise    bigint NOT NULL,
  amount_paise  bigint NOT NULL,
  pay_mode      text CHECK (pay_mode IN ('cash', 'upi', 'card')),
  reverses_id   uuid UNIQUE REFERENCES folio_line(id), -- a line is reversed at most once
  reason        text CHECK (reason IS NULL OR length(reason) BETWEEN 3 AND 200),
  source        text NOT NULL CHECK (source IN ('check_in', 'desk', 'checkout', 'night_audit')),
  created_by    uuid NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT clock_timestamp(), -- not now(): lines written in one transaction keep their order
  FOREIGN KEY (property_id, folio_id) REFERENCES folio (property_id, id),
  FOREIGN KEY (property_id, stay_id) REFERENCES stay (property_id, id),
  FOREIGN KEY (property_id, created_by) REFERENCES app_user (property_id, id),
  CHECK (kind <> 'charge' OR (charge_code IS NOT NULL AND pay_mode IS NULL AND unit_paise > 0 AND amount_paise = quantity * unit_paise)),
  CHECK (kind NOT IN ('payment', 'refund') OR (charge_code IS NULL AND pay_mode IS NOT NULL AND amount_paise > 0 AND amount_paise = unit_paise)),
  CHECK ((kind = 'reversal') = (reverses_id IS NOT NULL)),
  CHECK (kind <> 'reversal' OR reason IS NOT NULL)
);
CREATE INDEX folio_line_folio_idx ON folio_line (folio_id, created_at);
-- Each night of a stay is charged once. Checkout and the night audit can both try; the second one is a no-op.
CREATE UNIQUE INDEX folio_line_one_room_night ON folio_line (stay_id, business_date)
  WHERE kind = 'charge' AND charge_code IN ('ROOM', 'ROOM_CP', 'ROOM_MAP');

-- A reversal must exactly mirror a line of the same open folio. Nothing is added to a closed folio.
CREATE OR REPLACE FUNCTION folio_line_rules() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE o folio_line; f_status text;
BEGIN
  SELECT status INTO f_status FROM folio WHERE id = NEW.folio_id FOR SHARE;
  IF f_status IS DISTINCT FROM 'open' THEN RAISE EXCEPTION 'folio % is closed', NEW.folio_id USING ERRCODE = 'check_violation'; END IF;
  IF NEW.kind = 'reversal' THEN
    SELECT * INTO o FROM folio_line WHERE id = NEW.reverses_id;
    IF o.id IS NULL OR o.folio_id <> NEW.folio_id OR o.kind = 'reversal' OR NEW.amount_paise <> -o.amount_paise
       OR NEW.unit_paise <> -o.unit_paise OR NEW.quantity <> o.quantity
       OR NEW.charge_code IS DISTINCT FROM o.charge_code OR NEW.pay_mode IS DISTINCT FROM o.pay_mode OR NEW.stay_id IS DISTINCT FROM o.stay_id THEN
      RAISE EXCEPTION 'a reversal must mirror a line of the same folio' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER folio_line_rules BEFORE INSERT ON folio_line FOR EACH ROW EXECUTE FUNCTION folio_line_rules();

CREATE OR REPLACE FUNCTION append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION '% is append-only', TG_TABLE_NAME USING ERRCODE = 'insufficient_privilege'; END $$;
CREATE TRIGGER folio_line_append_only BEFORE UPDATE OR DELETE ON folio_line FOR EACH ROW EXECUTE FUNCTION append_only();

-- ---------------------------------------------------------------- invoices: numbered without gaps, never changed
-- Rule 46(b): consecutive serial numbers, unique within the financial year. The counter row is locked by the
-- UPDATE until the invoice commits, so two checkouts at once get 0001 and 0002, and a failed checkout leaves no gap.
CREATE TABLE doc_series (
  property_id uuid NOT NULL REFERENCES property(id),
  doc_type    text NOT NULL CHECK (doc_type IN ('tax_invoice', 'bill_of_supply')),
  fy          text NOT NULL CHECK (fy ~ '^[0-9]{2}-[0-9]{2}$'),
  next_number int NOT NULL DEFAULT 1 CHECK (next_number >= 1),
  PRIMARY KEY (property_id, doc_type, fy)
);

CREATE TABLE document (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  property_id      uuid NOT NULL REFERENCES property(id),
  doc_type         text NOT NULL CHECK (doc_type IN ('tax_invoice', 'bill_of_supply')),
  fy               text NOT NULL,
  seq              int NOT NULL CHECK (seq >= 1),
  number           text NOT NULL CHECK (length(number) <= 16 AND number ~ '^[A-Za-z0-9/-]+$'),
  doc_date         date NOT NULL,
  folio_id         uuid NOT NULL,
  stay_id          uuid,
  recipient_name   text NOT NULL,
  recipient_gstin  text CHECK (recipient_gstin IS NULL OR recipient_gstin ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$'),
  place_of_supply  char(2) NOT NULL,
  taxable_paise    bigint NOT NULL,
  cgst_paise       bigint NOT NULL,
  sgst_paise       bigint NOT NULL,
  igst_paise       bigint NOT NULL,
  non_gst_paise    bigint NOT NULL,
  round_off_paise  bigint NOT NULL,
  total_paise      bigint NOT NULL,
  snapshot         jsonb NOT NULL, -- everything printed, frozen: reprints are identical forever
  created_by       uuid NOT NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (property_id, id),
  UNIQUE (property_id, doc_type, fy, seq),
  UNIQUE (property_id, number),
  FOREIGN KEY (property_id, folio_id) REFERENCES folio (property_id, id),
  FOREIGN KEY (property_id, stay_id) REFERENCES stay (property_id, id),
  FOREIGN KEY (property_id, created_by) REFERENCES app_user (property_id, id),
  CHECK (taxable_paise + cgst_paise + sgst_paise + igst_paise + non_gst_paise + round_off_paise = total_paise)
);
-- One final invoice per folio. Corrections are credit notes (later), never a second invoice.
CREATE UNIQUE INDEX document_one_per_folio ON document (folio_id);
CREATE INDEX document_date_idx ON document (property_id, doc_date DESC, seq DESC);

-- Line by line, for the GST sales register and the SAC summary.
CREATE TABLE document_line (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  property_id   uuid NOT NULL REFERENCES property(id),
  document_id   uuid NOT NULL,
  line_no       int NOT NULL,
  description   text NOT NULL,
  sac           text NOT NULL,
  quantity      int NOT NULL,
  unit_paise    bigint NOT NULL,
  taxable_paise bigint NOT NULL,
  rate_bp       int NOT NULL,
  cgst_paise    bigint NOT NULL,
  sgst_paise    bigint NOT NULL,
  igst_paise    bigint NOT NULL,
  outside_gst   boolean NOT NULL,
  UNIQUE (document_id, line_no),
  FOREIGN KEY (property_id, document_id) REFERENCES document (property_id, id)
);
CREATE TRIGGER document_append_only BEFORE UPDATE OR DELETE ON document FOR EACH ROW EXECUTE FUNCTION append_only();
CREATE TRIGGER document_line_append_only BEFORE UPDATE OR DELETE ON document_line FOR EACH ROW EXECUTE FUNCTION append_only();

-- ---------------------------------------------------------------- row-level security
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['property_setting', 'room_type', 'room', 'guest', 'id_document', 'consent', 'booking', 'stay',
                           'folio', 'folio_line', 'doc_series', 'document', 'document_line'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant ON %I USING (property_id = current_property_id()) WITH CHECK (property_id = current_property_id())', t);
  END LOOP;
END $$;

-- ---------------------------------------------------------------- what the app role may do (still no DELETE anywhere)
GRANT SELECT, INSERT, UPDATE (upi_vpa, checkout_time, updated_at) ON property_setting TO pahuna_app;
GRANT SELECT, INSERT, UPDATE (name_en, name_hi, max_guests, rate_ep, rate_cp, rate_map, sort, active) ON room_type TO pahuna_app;
GRANT SELECT, INSERT, UPDATE (room_type_id, floor, hk_status, ooo_reason, active) ON room TO pahuna_app;
GRANT SELECT, INSERT, UPDATE (name, city) ON guest TO pahuna_app;
GRANT SELECT, INSERT ON id_document, consent TO pahuna_app;
GRANT SELECT, INSERT, UPDATE (status) ON booking TO pahuna_app;
GRANT SELECT, INSERT, UPDATE (status, departure, checked_out_at, checked_out_by) ON stay TO pahuna_app;
GRANT SELECT, INSERT, UPDATE (status, closed_at) ON folio TO pahuna_app;
GRANT SELECT, INSERT ON folio_line TO pahuna_app;
GRANT SELECT, INSERT, UPDATE (next_number) ON doc_series TO pahuna_app;
GRANT SELECT, INSERT ON document, document_line TO pahuna_app;
