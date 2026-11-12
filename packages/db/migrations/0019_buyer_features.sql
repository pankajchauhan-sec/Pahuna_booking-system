-- 0019 Features buyers ask for (S11, 2026-11-12).
--
-- * Other people in the room (D-60): each extra adult and child is a guest of their own, linked to the stay, with their
--   own masked ID (same rules as the main guest), their own registration consent, and their own Form C if foreign.
--   The registers list every person, with the main guest marked.
-- * Optional service charge on restaurant bills (D-13): off by default, a % per outlet, its own line on the bill, taxed
--   with the food; the guest can have it removed (one tap, recorded).
-- * Refunds of settled restaurant bills (D-66): a credit note (from the credit-note series) for some or all items, the
--   money back by cash / UPI / card, approved by a manager's PIN.
-- * Invoices by email (D-48): queued in the notification outbox with the HTML invoice, sent when there is internet.

-- ---------------------------------------------------------------- other people in the room
CREATE TABLE stay_guest (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  property_id    uuid NOT NULL REFERENCES property(id),
  stay_id        uuid NOT NULL,
  guest_id       uuid NOT NULL,
  age_group      text NOT NULL CHECK (age_group IN ('adult', 'child')),
  age            int CHECK (age BETWEEN 0 AND 120),
  relation       text NOT NULL CHECK (relation IN ('spouse', 'child', 'parent', 'sibling', 'relative', 'friend', 'colleague', 'other')),
  id_document_id uuid REFERENCES id_document(id),
  created_by     uuid NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (property_id, id),
  UNIQUE (stay_id, guest_id),
  CHECK (age IS NULL OR (age_group = 'child') = (age < 18)),
  CHECK (age_group = 'child' OR id_document_id IS NOT NULL),          -- every adult has an ID
  FOREIGN KEY (property_id, stay_id) REFERENCES stay (property_id, id),
  FOREIGN KEY (property_id, guest_id) REFERENCES guest (property_id, id),
  FOREIGN KEY (property_id, created_by) REFERENCES app_user (property_id, id)
);
CREATE INDEX stay_guest_stay ON stay_guest (stay_id);
CREATE INDEX stay_guest_guest ON stay_guest (guest_id);

-- Form C: one per foreign person in the stay (was one per stay).
ALTER TABLE form_c DROP CONSTRAINT form_c_stay_id_key;
ALTER TABLE form_c ADD CONSTRAINT form_c_one_per_person UNIQUE (stay_id, guest_id);

-- ---------------------------------------------------------------- optional service charge
ALTER TABLE outlet ADD COLUMN service_charge_bp int NOT NULL DEFAULT 0 CHECK (service_charge_bp BETWEEN 0 AND 1000);
ALTER TABLE pos_order
  ADD COLUMN sc_waived_at    timestamptz,
  ADD COLUMN sc_waived_by    uuid,
  ADD COLUMN sc_waive_reason text CHECK (length(sc_waive_reason) <= 80),
  ADD CONSTRAINT pos_order_sc_waived CHECK ((sc_waived_at IS NULL) = (sc_waived_by IS NULL)),
  ADD FOREIGN KEY (property_id, sc_waived_by) REFERENCES app_user (property_id, id);
ALTER TABLE folio_line DROP CONSTRAINT folio_line_charge_code_check;
ALTER TABLE folio_line ADD CONSTRAINT folio_line_charge_code_check
  CHECK (charge_code IN ('ROOM', 'ROOM_CP', 'ROOM_MAP', 'EXTRA_BED', 'FNB', 'FNB_ROOMSVC', 'SERVICE_CHARGE', 'LAUNDRY', 'LIQUOR'));

-- ---------------------------------------------------------------- refunds of settled restaurant bills
-- A refund of some items is a partial credit note: several may stand against one bill. Only one full credit note.
ALTER TABLE document ADD COLUMN partial boolean NOT NULL DEFAULT false;
ALTER TABLE document ADD CONSTRAINT document_partial_is_credit_note CHECK (NOT partial OR doc_type = 'credit_note');
DROP INDEX document_one_credit_note;
CREATE UNIQUE INDEX document_one_credit_note ON document (original_id) WHERE original_id IS NOT NULL AND NOT partial;

CREATE TABLE pos_refund (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  property_id  uuid NOT NULL REFERENCES property(id),
  order_id     uuid NOT NULL,
  document_id  uuid NOT NULL,                                  -- the credit note
  mode         text NOT NULL CHECK (mode IN ('cash', 'upi', 'card')),
  amount_paise bigint NOT NULL CHECK (amount_paise > 0),
  reason       text NOT NULL CHECK (length(reason) BETWEEN 3 AND 200),
  items        jsonb NOT NULL DEFAULT '[]',                   -- [{ lineId, qty }]
  created_by   uuid NOT NULL,
  approved_by  uuid NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (property_id, id),
  UNIQUE (document_id),
  FOREIGN KEY (property_id, order_id) REFERENCES pos_order (property_id, id),
  FOREIGN KEY (property_id, document_id) REFERENCES document (property_id, id),
  FOREIGN KEY (property_id, created_by) REFERENCES app_user (property_id, id),
  FOREIGN KEY (property_id, approved_by) REFERENCES app_user (property_id, id)
);
CREATE INDEX pos_refund_order ON pos_refund (order_id);
CREATE INDEX pos_refund_at ON pos_refund (property_id, created_at);
CREATE TRIGGER pos_refund_append_only BEFORE UPDATE OR DELETE ON pos_refund FOR EACH ROW EXECUTE FUNCTION append_only();

-- ---------------------------------------------------------------- invoices by email
ALTER TABLE notification DROP CONSTRAINT notification_kind_check;
ALTER TABLE notification ADD CONSTRAINT notification_kind_check CHECK (kind IN ('day_summary', 'invoice'));
ALTER TABLE notification
  ADD COLUMN html        text CHECK (length(html) <= 400000),
  ADD COLUMN document_id uuid,
  ADD COLUMN created_by  uuid,
  ADD FOREIGN KEY (property_id, document_id) REFERENCES document (property_id, id);
CREATE INDEX notification_document ON notification (document_id) WHERE document_id IS NOT NULL;
-- The guest's email, kept when the desk sends them an invoice (removed with the other register details on retention).
ALTER TABLE guest ADD COLUMN email text CHECK (email IS NULL OR (length(email) <= 120 AND email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'));

-- ---------------------------------------------------------------- tenancy, grants, sync
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['stay_guest', 'pos_refund'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant ON %I USING (property_id = current_property_id()) WITH CHECK (property_id = current_property_id())', t);
    EXECUTE format('CREATE TRIGGER %I AFTER INSERT OR UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION track_change()', t || '_sync', t);
  END LOOP;
END $$;
GRANT SELECT, INSERT ON stay_guest, pos_refund TO pahuna_app;
GRANT UPDATE (service_charge_bp) ON outlet TO pahuna_app;
GRANT UPDATE (sc_waived_at, sc_waived_by, sc_waive_reason) ON pos_order TO pahuna_app;
GRANT UPDATE (adults, children) ON stay TO pahuna_app;
GRANT UPDATE (email) ON guest TO pahuna_app;
