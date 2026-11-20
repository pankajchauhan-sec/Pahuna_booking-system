-- 0021 Restaurant S15 (2026-11-19): cash change, credit at settle, delivery orders, the customer's mobile.
--
-- * Cash: the cashier types what the customer handed over; the change is shown. The bill is still paid in full in cash;
--   what was handed over is kept on the payment (tendered_paise) for the shift's cash count.
-- * Credit: a bill can be settled "on credit", to a company account (the same city ledger the desk uses at checkout,
--   so the company's statement shows the restaurant bill) or to a named customer with a mobile (customer dues, paid
--   later, in parts if they like). A manager approves with their PIN.
--   Why a pos_payment mode and not only a separate table: a settled bill's payments must add up to its total (the
--   rule every settle, bill list and receipt already relies on), exactly like the folio's 'company' pay mode at
--   checkout. So the credit part of a bill is a pos_payment row with mode 'company' or 'due', and every query that
--   counts money (collections, the shift's cash, the night audit) only counts cash / UPI / card. What is owed lives
--   where it is collected: ledger_entry for a company (its invoice entry points at the restaurant bill) and pos_due for
--   a customer, with pos_due_payment rows for the money when it comes (that is when it is counted as collected).
-- * Delivery orders: a fourth order kind, with the address, an optional landmark, the delivery charge (a line on the
--   bill, taxed as the food is, D-04), the rider, how it is paid (cash / UPI on delivery, or prepaid), and its status
--   preparing → out for delivery → delivered.
-- * Visit history: orders are looked up by the customer's mobile (pos_order.phone, already there), so an index.
--
-- Sync and backups copy whole rows (to_jsonb), so the new columns travel with no other change; the two new tables are
-- added to the sync list (packages/domain/src/sync.ts).

-- ---------------------------------------------------------------- delivery orders
ALTER TABLE pos_order DROP CONSTRAINT pos_order_kind_check;
ALTER TABLE pos_order ADD CONSTRAINT pos_order_kind_check CHECK (kind IN ('dine_in', 'takeaway', 'room_service', 'delivery'));
ALTER TABLE pos_order
  ADD COLUMN delivery_address  text CHECK (length(delivery_address) <= 200),
  ADD COLUMN delivery_landmark text NOT NULL DEFAULT '' CHECK (length(delivery_landmark) <= 80),
  ADD COLUMN delivery_paise    bigint NOT NULL DEFAULT 0 CHECK (delivery_paise BETWEEN 0 AND 100000),
  ADD COLUMN rider             text NOT NULL DEFAULT '' CHECK (length(rider) <= 40),
  ADD COLUMN delivery_pay      text CHECK (delivery_pay IN ('cash', 'upi', 'prepaid')),
  ADD COLUMN delivery_status   text CHECK (delivery_status IN ('preparing', 'out', 'delivered')),
  ADD COLUMN out_at            timestamptz,
  ADD COLUMN delivered_at      timestamptz,
  ADD CONSTRAINT pos_order_delivery CHECK ((kind = 'delivery') = (delivery_address IS NOT NULL AND delivery_status IS NOT NULL AND delivery_pay IS NOT NULL)),
  ADD CONSTRAINT pos_order_delivery_phone CHECK (kind <> 'delivery' OR phone <> '');
CREATE INDEX pos_order_phone ON pos_order (property_id, phone) WHERE phone <> '';

-- ---------------------------------------------------------------- cash received; credit modes
ALTER TABLE pos_payment DROP CONSTRAINT pos_payment_mode_check;
ALTER TABLE pos_payment ADD CONSTRAINT pos_payment_mode_check CHECK (mode IN ('cash', 'upi', 'card', 'company', 'due'));
ALTER TABLE pos_payment
  ADD COLUMN tendered_paise bigint,
  ADD COLUMN company_id     uuid,
  ADD CONSTRAINT pos_payment_tendered CHECK (tendered_paise IS NULL OR (mode = 'cash' AND tendered_paise >= amount_paise)),
  ADD CONSTRAINT pos_payment_company CHECK ((mode = 'company') = (company_id IS NOT NULL)),
  ADD FOREIGN KEY (property_id, company_id) REFERENCES company (property_id, id);

-- ---------------------------------------------------------------- customer dues
CREATE TABLE pos_due (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  property_id  uuid NOT NULL REFERENCES property(id),
  order_id     uuid NOT NULL,
  document_id  uuid NOT NULL,                       -- the restaurant bill
  name         text NOT NULL CHECK (length(name) BETWEEN 2 AND 60),
  phone        text NOT NULL CHECK (phone ~ '^[6-9][0-9]{9}$'),
  amount_paise bigint NOT NULL CHECK (amount_paise > 0),
  created_by   uuid NOT NULL,
  approved_by  uuid NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (property_id, id),
  UNIQUE (order_id),
  FOREIGN KEY (property_id, order_id) REFERENCES pos_order (property_id, id),
  FOREIGN KEY (property_id, document_id) REFERENCES document (property_id, id),
  FOREIGN KEY (property_id, created_by) REFERENCES app_user (property_id, id),
  FOREIGN KEY (property_id, approved_by) REFERENCES app_user (property_id, id)
);
CREATE INDEX pos_due_phone ON pos_due (property_id, phone);
CREATE TRIGGER pos_due_append_only BEFORE UPDATE OR DELETE ON pos_due FOR EACH ROW EXECUTE FUNCTION append_only();

-- Money received against a due: this is when it counts as collected (cash in the drawer, UPI, card).
CREATE TABLE pos_due_payment (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  property_id  uuid NOT NULL REFERENCES property(id),
  due_id       uuid NOT NULL,
  mode         text NOT NULL CHECK (mode IN ('cash', 'upi', 'card')),
  amount_paise bigint NOT NULL CHECK (amount_paise > 0),
  created_by   uuid NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (property_id, due_id) REFERENCES pos_due (property_id, id),
  FOREIGN KEY (property_id, created_by) REFERENCES app_user (property_id, id)
);
CREATE INDEX pos_due_payment_due ON pos_due_payment (due_id);
CREATE INDEX pos_due_payment_at ON pos_due_payment (property_id, created_at);
CREATE TRIGGER pos_due_payment_append_only BEFORE UPDATE OR DELETE ON pos_due_payment FOR EACH ROW EXECUTE FUNCTION append_only();

-- ---------------------------------------------------------------- tenancy, grants, sync
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['pos_due', 'pos_due_payment'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant ON %I USING (property_id = current_property_id()) WITH CHECK (property_id = current_property_id())', t);
    EXECUTE format('CREATE TRIGGER %I AFTER INSERT OR UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION track_change()', t || '_sync', t);
  END LOOP;
END $$;
GRANT SELECT, INSERT ON pos_due, pos_due_payment TO pahuna_app;
GRANT UPDATE (rider, delivery_status, out_at, delivered_at) ON pos_order TO pahuna_app;
