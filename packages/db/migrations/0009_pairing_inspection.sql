-- 0009 Phone pairing and room inspection (decisions D-54, D-55, 2026-11-08).
--
-- Pairing: the owner shows a one-time QR code for one staff member; their phone scans it and is signed in as them.
-- The record says who paired which person's phone, when, and on what device. A housekeeper paired this way needs no
-- password (many have no email and find passwords hard); removing the person signs the phone out at once.
-- Inspection: an option per hotel. When on, a cleaned room waits for the supervisor before it is Ready.

CREATE TABLE device_pairing (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  property_id uuid NOT NULL REFERENCES property(id),
  user_id     uuid NOT NULL,
  token_hash  bytea NOT NULL UNIQUE,              -- sha256 of the code in the QR; the code itself is never stored
  created_by  uuid NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  expires_at  timestamptz NOT NULL,
  used_at     timestamptz,
  device      text,                               -- the phone's browser description, when used
  session_id  uuid,
  FOREIGN KEY (property_id, user_id) REFERENCES app_user (property_id, id),
  FOREIGN KEY (property_id, created_by) REFERENCES app_user (property_id, id)
);
CREATE INDEX device_pairing_user_idx ON device_pairing (user_id);

-- A phone session made by pairing remembers who paired it.
ALTER TABLE session ADD COLUMN paired_by uuid;

-- Housekeepers may be active with a paired phone and no password. Everyone else still needs a password.
ALTER TABLE app_user DROP CONSTRAINT app_user_check1;
ALTER TABLE app_user ADD CONSTRAINT app_user_active_needs_password CHECK (status <> 'active' OR password_hash IS NOT NULL OR role = 'housekeeper');

-- Inspection.
ALTER TABLE property_setting ADD COLUMN hk_inspect boolean NOT NULL DEFAULT false;
ALTER TABLE room DROP CONSTRAINT room_hk_status_check;
ALTER TABLE room ADD CONSTRAINT room_hk_status_check CHECK (hk_status IN ('clean', 'dirty', 'inspect'));
ALTER TABLE room_status_event DROP CONSTRAINT room_status_event_action_check;
ALTER TABLE room_status_event ADD CONSTRAINT room_status_event_action_check
  CHECK (action IN ('assign', 'start', 'clean', 'service', 'issue', 'issue_cleared', 'dirty', 'inspected', 'failed'));

ALTER TABLE device_pairing ENABLE ROW LEVEL SECURITY; ALTER TABLE device_pairing FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON device_pairing USING (property_id = current_property_id()) WITH CHECK (property_id = current_property_id());
GRANT SELECT, INSERT, UPDATE (used_at, device, session_id) ON device_pairing TO pahuna_app;
GRANT UPDATE (hk_inspect) ON property_setting TO pahuna_app;
