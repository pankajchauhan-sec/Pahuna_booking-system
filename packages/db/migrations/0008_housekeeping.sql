-- 0008 Housekeeping (S2): who is cleaning which room, since when, daily service for staying guests, problems reported
-- from the room, and a log of every step (who cleaned what, and how long it took).

ALTER TABLE room ADD COLUMN hk_assignee uuid;
ALTER TABLE room ADD COLUMN hk_started_at timestamptz;      -- set while someone is cleaning it now
ALTER TABLE room ADD COLUMN hk_service_date date;           -- last day a staying guest's room had its daily service
ALTER TABLE room ADD COLUMN hk_issue text CHECK (hk_issue IS NULL OR length(hk_issue) BETWEEN 3 AND 200); -- reported from the room, open until cleared
ALTER TABLE room ADD CONSTRAINT room_hk_assignee_fk FOREIGN KEY (property_id, hk_assignee) REFERENCES app_user (property_id, id);
ALTER TABLE room ADD CONSTRAINT room_hk_started_needs_person CHECK (hk_started_at IS NULL OR hk_assignee IS NOT NULL);

CREATE TABLE room_status_event (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  property_id uuid NOT NULL REFERENCES property(id),
  room_id     uuid NOT NULL,
  action      text NOT NULL CHECK (action IN ('assign', 'start', 'clean', 'service', 'issue', 'issue_cleared', 'dirty')),
  assignee    uuid,
  note        text CHECK (note IS NULL OR length(note) <= 200),
  minutes     int CHECK (minutes IS NULL OR minutes >= 0), -- start → finish, for "how long does a room take"
  actor_id    uuid NOT NULL,
  at          timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (property_id, room_id) REFERENCES room (property_id, id),
  FOREIGN KEY (property_id, actor_id) REFERENCES app_user (property_id, id)
);
CREATE INDEX room_status_event_room_idx ON room_status_event (room_id, at DESC);
CREATE TRIGGER room_status_event_append_only BEFORE UPDATE OR DELETE ON room_status_event FOR EACH ROW EXECUTE FUNCTION append_only();

ALTER TABLE room_status_event ENABLE ROW LEVEL SECURITY; ALTER TABLE room_status_event FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON room_status_event USING (property_id = current_property_id()) WITH CHECK (property_id = current_property_id());
GRANT SELECT, INSERT ON room_status_event TO pahuna_app;
GRANT UPDATE (hk_assignee, hk_started_at, hk_service_date, hk_issue) ON room TO pahuna_app;
