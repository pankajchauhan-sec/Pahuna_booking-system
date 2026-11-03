-- 0005 Purchase enquiries from the product site (pahuna.cynatech.in). Cynatech calls each one back.
-- Personal data (DPDP): only what is needed to call back, collected with consent for that one purpose, and deleted
-- 12 months after the last contact unless the hotel becomes a client (purge_enquiries, run by the nightly job).

CREATE TABLE enquiry (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  at          timestamptz NOT NULL DEFAULT now(),
  name        text NOT NULL CHECK (length(name) BETWEEN 2 AND 80),
  phone       text NOT NULL CHECK (phone ~ '^[6-9][0-9]{9}$'),
  email       text CHECK (email IS NULL OR (length(email) <= 120 AND email LIKE '%_@_%')),
  hotel       text NOT NULL CHECK (length(hotel) BETWEEN 2 AND 120),
  city        text NOT NULL CHECK (length(city) BETWEEN 2 AND 80),
  rooms       int CHECK (rooms BETWEEN 1 AND 500),
  wants       text NOT NULL CHECK (wants IN ('rooms', 'rest', 'both')),
  edition     text NOT NULL CHECK (edition IN ('offline', 'online', 'unsure')),
  message     text CHECK (length(message) <= 1000),
  lang        text NOT NULL CHECK (lang IN ('en', 'hi')),
  ip          text,
  consent_at  timestamptz NOT NULL,                     -- ticked "Cynatech may call me about Pahuna"
  status      text NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'called', 'won', 'lost')),
  note        text,
  handled_by  text,
  handled_at  timestamptz
);
CREATE INDEX enquiry_new ON enquiry (at DESC) WHERE status = 'new';

-- The public site can only add enquiries; reading them is Cynatech-only (owner connection).
GRANT INSERT ON enquiry TO pahuna_app;

CREATE FUNCTION purge_enquiries() RETURNS integer LANGUAGE sql VOLATILE AS $$
  WITH d AS (DELETE FROM enquiry WHERE status <> 'won' AND coalesce(handled_at, at) < now() - interval '12 months' RETURNING 1)
  SELECT count(*)::int FROM d;
$$;
REVOKE ALL ON FUNCTION purge_enquiries() FROM PUBLIC;
