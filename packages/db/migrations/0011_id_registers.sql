-- 0011 Guest ID, encryption, consent, registers and retention (S3, 2026-11-08).
--
-- What is kept, and how:
-- * Aadhaar, licence, voter ID: still the masked number only (XXXX XXXX 1234). An Aadhaar read from its Secure QR is
--   marked verified only when UIDAI's signature checked out on the server.
-- * Passport: the full number is needed for Form C, so it is kept encrypted (AES-256-GCM) under the property's data key,
--   which is itself encrypted by a master key that lives in a file outside the database (envelope encryption). A blind
--   index (HMAC) finds a returning guest's passport without decrypting anything.
-- * ID photos: each photo has its own key. Purging a photo erases its key and its bytes, so even old backups can't
--   be read (crypto-shredding).
-- * Every look at a full number, a photo or a Form C is logged in id_access, which can't be changed.
-- * Registers are read from stays, guests and IDs; nothing is copied.

-- ---------------------------------------------------------------- keys
CREATE TABLE data_key (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  property_id uuid NOT NULL REFERENCES property(id),
  wrapped     bytea NOT NULL,              -- the 32-byte key, sealed with the master key (iv | tag | ciphertext)
  kek_id      text NOT NULL,               -- which master key sealed it (rotation)
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (property_id, id)
);
CREATE UNIQUE INDEX data_key_one_per_property ON data_key (property_id);

-- ---------------------------------------------------------------- guest and stay details for the registers
ALTER TABLE guest
  ADD COLUMN nationality text NOT NULL DEFAULT 'IND' CHECK (nationality ~ '^([A-Z]{3}|D)$'),
  ADD COLUMN gender      text CHECK (gender IN ('M', 'F', 'T')),
  ADD COLUMN birth_year  int CHECK (birth_year BETWEEN 1900 AND 2100),
  ADD COLUMN care_of     text NOT NULL DEFAULT '' CHECK (length(care_of) <= 80),
  ADD COLUMN address     text NOT NULL DEFAULT '' CHECK (length(address) <= 200),
  ADD COLUMN purged_at   timestamptz;     -- register details removed after the retention period

ALTER TABLE stay
  ADD COLUMN coming_from text NOT NULL DEFAULT '' CHECK (length(coming_from) <= 60),
  ADD COLUMN going_to    text NOT NULL DEFAULT '' CHECK (length(going_to) <= 60),
  ADD COLUMN purpose     text CHECK (purpose IN ('tourism', 'pilgrimage', 'business', 'family', 'medical', 'education', 'other'));

-- ---------------------------------------------------------------- ID documents
ALTER TABLE id_document DROP CONSTRAINT id_document_verifier_check;
ALTER TABLE id_document
  ADD COLUMN stay_id     uuid,
  ADD COLUMN number_enc  bytea,             -- passport only: the full number, encrypted with the property's data key
  ADD COLUMN number_bidx text,              -- HMAC of the number: finds the same passport again without decrypting
  ADD COLUMN key_id      uuid,
  ADD COLUMN country     text CHECK (country ~ '^([A-Z]{3}|D)$'),
  ADD COLUMN expires_on  date,
  ADD CONSTRAINT id_document_verifier_check CHECK (verifier IN ('typed', 'qr', 'mrz')),
  ADD CONSTRAINT id_document_full_number_only_passport CHECK (number_enc IS NULL OR doc_type = 'passport'),
  ADD CONSTRAINT id_document_enc_has_key CHECK ((number_enc IS NULL) = (key_id IS NULL)),
  ADD FOREIGN KEY (property_id, key_id) REFERENCES data_key (property_id, id);
CREATE INDEX id_document_bidx ON id_document (property_id, number_bidx) WHERE number_bidx IS NOT NULL;
CREATE INDEX id_document_guest_idx ON id_document (guest_id);
CREATE INDEX id_document_stay_idx ON id_document (stay_id);

-- Photos of IDs. One key per photo, sealed with the master key; a purge empties both.
CREATE TABLE id_image (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  property_id    uuid NOT NULL REFERENCES property(id),
  id_document_id uuid NOT NULL REFERENCES id_document(id),
  side           text NOT NULL CHECK (side IN ('front', 'back')),
  bytes          int NOT NULL CHECK (bytes > 0),
  wrapped_key    bytea,
  data           bytea,                     -- iv | tag | encrypted JPEG
  kek_id         text NOT NULL,
  created_by     uuid NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  purged_at      timestamptz,
  purge_reason   text CHECK (purge_reason IN ('retention', 'guest_request')),
  CHECK ((purged_at IS NULL) = (data IS NOT NULL AND wrapped_key IS NOT NULL)),
  FOREIGN KEY (property_id, created_by) REFERENCES app_user (property_id, id)
);
CREATE INDEX id_image_doc_idx ON id_image (id_document_id);

-- Form C for a foreign guest: the details are one encrypted record; what the lists need stays readable.
CREATE TABLE form_c (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  property_id   uuid NOT NULL REFERENCES property(id),
  stay_id       uuid NOT NULL UNIQUE,
  guest_id      uuid NOT NULL,
  nationality   text NOT NULL,
  visa_type     text NOT NULL DEFAULT '',
  visa_expires  date,
  details_enc   bytea,                      -- null after the retention period
  key_id        uuid,
  status        text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'submitted')),
  frro_ref      text CHECK (length(frro_ref) <= 40),
  submitted_by  uuid,
  submitted_at  timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now(),
  CHECK ((status = 'submitted') = (submitted_at IS NOT NULL AND submitted_by IS NOT NULL)),
  FOREIGN KEY (property_id, guest_id) REFERENCES guest (property_id, id),
  FOREIGN KEY (property_id, key_id) REFERENCES data_key (property_id, id),
  FOREIGN KEY (property_id, submitted_by) REFERENCES app_user (property_id, id)
);

-- Who looked at what. Append-only.
CREATE TABLE id_access (
  id             bigserial PRIMARY KEY,
  property_id    uuid NOT NULL REFERENCES property(id),
  user_id        uuid NOT NULL,
  what           text NOT NULL CHECK (what IN ('passport_number', 'image', 'form_c', 'register_export')),
  id_document_id uuid,
  id_image_id    uuid,
  form_c_id      uuid,
  detail         text NOT NULL DEFAULT '' CHECK (length(detail) <= 120),
  at             timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (property_id, user_id) REFERENCES app_user (property_id, id)
);
CREATE INDEX id_access_at_idx ON id_access (property_id, at DESC);
CREATE TRIGGER id_access_append_only BEFORE UPDATE OR DELETE ON id_access FOR EACH ROW EXECUTE FUNCTION append_only();

-- Consent can now also be given or withdrawn later, at the desk.
ALTER TABLE consent DROP CONSTRAINT consent_method_check;
ALTER TABLE consent ADD CONSTRAINT consent_method_check CHECK (method IN ('staff_attested', 'guest_request'));
CREATE TRIGGER consent_append_only BEFORE UPDATE OR DELETE ON consent FOR EACH ROW EXECUTE FUNCTION append_only();

-- ---------------------------------------------------------------- retention (D-06)
ALTER TABLE property_setting
  ADD COLUMN id_image_days   int NOT NULL DEFAULT 30 CHECK (id_image_days BETWEEN 1 AND 365),
  ADD COLUMN register_years  int NOT NULL DEFAULT 3 CHECK (register_years BETWEEN 1 AND 10),
  ADD COLUMN retention_ran_on date;

-- The daily retention job runs for every property; the app role may list them, nothing more.
CREATE OR REPLACE FUNCTION property_ids() RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS
  $$ SELECT id FROM property ORDER BY id $$;
REVOKE ALL ON FUNCTION property_ids() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION property_ids() TO pahuna_app;

-- ---------------------------------------------------------------- tenancy and grants (still no DELETE anywhere)
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['data_key', 'id_image', 'form_c', 'id_access'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant ON %I USING (property_id = current_property_id()) WITH CHECK (property_id = current_property_id())', t);
  END LOOP;
END $$;
GRANT SELECT, INSERT ON data_key, id_access TO pahuna_app;
GRANT USAGE ON SEQUENCE id_access_id_seq TO pahuna_app;
GRANT SELECT, INSERT, UPDATE (wrapped_key, data, purged_at, purge_reason) ON id_image TO pahuna_app;
GRANT SELECT, INSERT, UPDATE (status, frro_ref, submitted_by, submitted_at, details_enc, key_id) ON form_c TO pahuna_app;
GRANT UPDATE (nationality, gender, birth_year, care_of, address, phone, purged_at) ON guest TO pahuna_app;
GRANT UPDATE (coming_from, going_to, purpose) ON stay TO pahuna_app;
GRANT UPDATE (number_enc, number_bidx, key_id) ON id_document TO pahuna_app;
GRANT UPDATE (id_image_days, register_years, retention_ran_on) ON property_setting TO pahuna_app;
