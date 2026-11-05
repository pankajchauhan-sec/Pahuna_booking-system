-- 0007 Bookings (S2): advance bookings by room type (room assigned later) or by room, holds that expire,
-- cancellations and no-shows, a booking number people can say on the phone, and one folio per room (stay),
-- so a booking of three rooms checks out room by room.
--
-- Selling more rooms of a type than exist is prevented in the API: every sale of a type first locks that
-- room_type row (SELECT … FOR UPDATE), then counts. A room is still never sold twice (stay_no_double_booking).

-- ---------------------------------------------------------------- stays: unassigned, held, cancelled, no-show
ALTER TABLE stay ALTER COLUMN room_id DROP NOT NULL;
ALTER TABLE stay DROP CONSTRAINT stay_status_check;
ALTER TABLE stay ADD CONSTRAINT stay_status_check CHECK (status IN ('hold', 'confirmed', 'in_house', 'checked_out', 'cancelled', 'no_show'));
ALTER TABLE stay ADD COLUMN hold_expires_at timestamptz;
ALTER TABLE stay ADD COLUMN cancelled_at timestamptz;
ALTER TABLE stay ADD COLUMN cancel_reason text CHECK (cancel_reason IS NULL OR length(cancel_reason) BETWEEN 3 AND 200);
-- A hold keeps a room type, not a room, and always has an expiry. A guest in house always has a room.
ALTER TABLE stay ADD CONSTRAINT stay_hold_rules CHECK (status <> 'hold' OR (hold_expires_at IS NOT NULL AND room_id IS NULL));
ALTER TABLE stay ADD CONSTRAINT stay_room_when_in CHECK (status NOT IN ('in_house', 'checked_out') OR room_id IS NOT NULL);
ALTER TABLE stay ADD CONSTRAINT stay_cancel_rules CHECK ((status IN ('cancelled', 'no_show')) = (cancelled_at IS NOT NULL));
CREATE INDEX stay_dates_idx ON stay (property_id, arrival, departure);

-- ---------------------------------------------------------------- bookings: number, source reference, note
ALTER TABLE booking DROP CONSTRAINT booking_status_check;
ALTER TABLE booking ADD CONSTRAINT booking_status_check CHECK (status IN ('hold', 'confirmed', 'in_house', 'checked_out', 'cancelled', 'no_show'));
ALTER TABLE booking ADD COLUMN ref int;
ALTER TABLE booking ADD COLUMN ota_ref text CHECK (ota_ref IS NULL OR length(ota_ref) BETWEEN 1 AND 40);
ALTER TABLE booking ADD COLUMN note text NOT NULL DEFAULT '' CHECK (length(note) <= 300);
WITH n AS (SELECT id, 1000 + row_number() OVER (PARTITION BY property_id ORDER BY created_at, id) AS r FROM booking)
  UPDATE booking b SET ref = n.r FROM n WHERE n.id = b.id;
ALTER TABLE booking ALTER COLUMN ref SET NOT NULL;
ALTER TABLE booking ADD CONSTRAINT booking_ref_uq UNIQUE (property_id, ref);

-- Per-property counters (booking numbers). Same locking as doc_series: no two bookings get one number.
CREATE TABLE property_counter (
  property_id uuid NOT NULL REFERENCES property(id),
  name        text NOT NULL CHECK (name IN ('booking')),
  next_value  int NOT NULL CHECK (next_value >= 1),
  PRIMARY KEY (property_id, name)
);
INSERT INTO property_counter (property_id, name, next_value) SELECT property_id, 'booking', max(ref) + 1 FROM booking GROUP BY property_id;

-- ---------------------------------------------------------------- one folio per stay
ALTER TABLE folio ADD COLUMN stay_id uuid;
UPDATE folio f SET stay_id = (SELECT s.id FROM stay s WHERE s.booking_id = f.booking_id ORDER BY s.arrival, s.id LIMIT 1);
ALTER TABLE folio ALTER COLUMN stay_id SET NOT NULL;
ALTER TABLE folio ADD CONSTRAINT folio_stay_fk FOREIGN KEY (property_id, stay_id) REFERENCES stay (property_id, id);
CREATE UNIQUE INDEX folio_one_per_stay ON folio (stay_id);

-- ---------------------------------------------------------------- row-level security and grants
ALTER TABLE property_counter ENABLE ROW LEVEL SECURITY; ALTER TABLE property_counter FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON property_counter USING (property_id = current_property_id()) WITH CHECK (property_id = current_property_id());
GRANT SELECT, INSERT, UPDATE (next_value) ON property_counter TO pahuna_app;
GRANT UPDATE (note) ON booking TO pahuna_app;
GRANT UPDATE (room_id, arrival, adults, children, hold_expires_at, cancelled_at, cancel_reason, checked_in_at, checked_in_by) ON stay TO pahuna_app;
