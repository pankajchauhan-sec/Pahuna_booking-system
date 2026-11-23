-- 0023 Control and owner (S17): the day lock, early checkouts kept for the leak report, the owner's alert limit.
--
-- 1. Day lock. When the night audit closes a business date it records it in property_setting.audited_through. From
--    then on nothing that is money may be written with that date or an earlier one: folio lines (charges, payments,
--    discounts, refunds, reversals), invoices and credit notes, and a restaurant bill or its items. The database refuses
--    it (SQLSTATE PHDAY), so no screen, script or later code can go round it. Corrections are made today: a reversal or
--    a credit note dated today, a payment today. The API turns PHDAY into "That day is closed by the night audit. Post
--    the correction today." (409 day_closed).
--    The restaurant's business day turns at 4 am (D-49, D-63); the night audit may run earlier (audit hour 0-8). So a
--    new restaurant order, and a running order (or one reopened by a credit note), always belongs to the first day that
--    is still open: its business_date is moved forward by the trigger instead of being refused. The night audit itself
--    carries orders still running at its close to the next day (apps/api/src/audit/night-audit.ts).
--    A bill of a closed day may still be paid (billed -> settled, the payment is today's); nothing else on it changes.
--    Backups are restored with triggers paused (session_replication_role = replica), so old rows go back as they were.
-- 2. stay.booked_departure: checkout sets departure to the day the guest left; the date they had booked is kept here
--    when they leave early, for the leak report ("early checkouts with no refund").
-- 3. property_setting.alert_amount_paise: a discount or refund at or above this shows on the owner's alerts (D-110).

-- ---------------------------------------------------------------- 1. the day lock
CREATE OR REPLACE FUNCTION day_closed_through(p uuid) RETURNS date LANGUAGE sql STABLE AS
  $$ SELECT audited_through FROM property_setting WHERE property_id = p $$;

CREATE OR REPLACE FUNCTION day_lock_refuse(d date, closed date) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'That day is closed by the night audit. Post the correction today.'
    USING ERRCODE = 'PHDAY', DETAIL = format('dated %s; closed through %s', d, closed);
END $$;

-- Folio lines and invoices are append-only already (0006): only new rows need the check.
CREATE OR REPLACE FUNCTION day_lock_folio_line() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE c date := day_closed_through(NEW.property_id);
BEGIN
  IF c IS NOT NULL AND NEW.business_date <= c THEN PERFORM day_lock_refuse(NEW.business_date, c); END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER day_lock BEFORE INSERT ON folio_line FOR EACH ROW EXECUTE FUNCTION day_lock_folio_line();

CREATE OR REPLACE FUNCTION day_lock_document() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE c date := day_closed_through(NEW.property_id);
BEGIN
  IF c IS NOT NULL AND NEW.doc_date <= c THEN PERFORM day_lock_refuse(NEW.doc_date, c); END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER day_lock BEFORE INSERT ON document FOR EACH ROW EXECUTE FUNCTION day_lock_document();

CREATE OR REPLACE FUNCTION day_lock_pos_order() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE c date := day_closed_through(NEW.property_id);
BEGIN
  IF c IS NULL THEN RETURN NEW; END IF;
  -- A new order, a running one, or one reopened (a credit note on its bill): the first open day.
  IF TG_OP = 'INSERT' OR NEW.status = 'open' THEN
    IF NEW.business_date <= c THEN NEW.business_date := c + 1; END IF;
    RETURN NEW;
  END IF;
  IF OLD.business_date > c AND NEW.business_date > c THEN RETURN NEW; END IF;
  IF to_jsonb(NEW) = to_jsonb(OLD) THEN RETURN NEW; END IF;
  -- A closed day's bill: only paid (or settled some other way) afterwards, the bill itself unchanged.
  IF OLD.status = 'billed' AND NEW.status NOT IN ('open', 'billed', 'cancelled', 'merged')
     AND NEW.document_id IS NOT DISTINCT FROM OLD.document_id AND NEW.discount_paise = OLD.discount_paise
     AND NEW.business_date = OLD.business_date THEN
    RETURN NEW;
  END IF;
  PERFORM day_lock_refuse(least(OLD.business_date, NEW.business_date), c);
  RETURN NULL;
END $$;
CREATE TRIGGER day_lock BEFORE INSERT OR UPDATE ON pos_order FOR EACH ROW EXECUTE FUNCTION day_lock_pos_order();

-- Items on a bill of a closed day can't be added, changed, moved or removed (a running order is never on a closed day).
CREATE OR REPLACE FUNCTION day_lock_pos_line() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE c date; o record;
BEGIN
  c := day_closed_through(coalesce(NEW.property_id, OLD.property_id));
  IF c IS NOT NULL THEN
    FOR o IN SELECT business_date, status FROM pos_order
             WHERE id IN (CASE WHEN TG_OP <> 'DELETE' THEN NEW.order_id END, CASE WHEN TG_OP <> 'INSERT' THEN OLD.order_id END) LOOP
      IF o.status <> 'open' AND o.business_date <= c THEN PERFORM day_lock_refuse(o.business_date, c); END IF;
    END LOOP;
  END IF;
  RETURN coalesce(NEW, OLD);
END $$;
CREATE TRIGGER day_lock BEFORE INSERT OR UPDATE OR DELETE ON pos_line FOR EACH ROW EXECUTE FUNCTION day_lock_pos_line();

-- The night audit moves orders still running at its close to the next day.
GRANT UPDATE (business_date) ON pos_order TO pahuna_app;
GRANT EXECUTE ON FUNCTION day_closed_through(uuid), day_lock_refuse(date, date) TO pahuna_app;

-- ---------------------------------------------------------------- 2. the booked departure of an early checkout
ALTER TABLE stay ADD COLUMN booked_departure date;

CREATE OR REPLACE FUNCTION stay_keep_booked_departure() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status = 'checked_out' AND OLD.status = 'in_house' AND NEW.departure < OLD.departure THEN
    NEW.booked_departure := OLD.departure;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER stay_keep_booked_departure BEFORE UPDATE ON stay FOR EACH ROW EXECUTE FUNCTION stay_keep_booked_departure();

-- ---------------------------------------------------------------- 3. the owner's alert limit
ALTER TABLE property_setting ADD COLUMN alert_amount_paise bigint NOT NULL DEFAULT 200000 CHECK (alert_amount_paise BETWEEN 0 AND 100000000);
GRANT UPDATE (alert_amount_paise) ON property_setting TO pahuna_app;
