-- 0020 A company's contact person: name and phone as two fields (D-95, 2026-11-17).
--
-- Until now a company account had one free-text "contact" box. The owner decided it should be the person to call
-- (point of contact) and their phone, kept apart so the phone can be checked and dialled. Existing text is split:
-- if it holds a phone number (a 10-digit mobile, or a landline with its STD code), that goes into contact_phone
-- (stored like the app stores phones: 10 digits for a mobile, 0 + 10 digits for a landline) and what is left, tidied
-- of separators and words like "Ph:", becomes contact_name; otherwise the whole text becomes contact_name. The app
-- asks for both when a company is next edited. Sync and backups copy whole rows (to_jsonb / json_agg), so no column
-- list needs changing, and the old column is dropped.

ALTER TABLE company
  ADD COLUMN contact_name  text NOT NULL DEFAULT '' CHECK (length(contact_name) <= 80),
  ADD COLUMN contact_phone text NOT NULL DEFAULT '' CHECK (contact_phone ~ '^([6-9][0-9]{9}|0[1-5][0-9]{9})?$');

WITH found AS (
  -- The first run of digits (spaces, dashes and a leading + allowed between them) that is long enough to be a phone.
  SELECT id, contact, substring(contact FROM '\+?[0-9][0-9 ()-]{8,}[0-9]') AS raw FROM company WHERE btrim(contact) <> ''
), digits AS (
  SELECT id, contact, raw, regexp_replace(coalesce(raw, ''), '[^0-9]', '', 'g') AS d FROM found
), phone AS (
  -- The same reading as checkIndianPhone in packages/domain: a mobile (+91 or 0 dropped), else a landline kept as 0 + 10 digits.
  SELECT id, contact, raw, CASE
      WHEN d ~ '^(91)?[6-9][0-9]{9}$' OR d ~ '^0[6-9][0-9]{9}$' THEN right(d, 10)
      WHEN d ~ '^(91|0)?[1-5][0-9]{9}$' THEN '0' || right(d, 10)
      ELSE '' END AS p
  FROM digits
)
UPDATE company c SET
  contact_phone = phone.p,
  contact_name = CASE WHEN phone.p = '' THEN left(btrim(regexp_replace(c.contact, '\s+', ' ', 'g')), 80)
    ELSE left(btrim(regexp_replace(regexp_replace(replace(c.contact, phone.raw, ' '),
           '\m(ph|phone|mob|mobile|tel|contact)\M\.?(\s*no\M\.?)?', ' ', 'gi'), '[\s,;:/|()–-]+', ' ', 'g'), ' .'), 80) END
FROM phone WHERE phone.id = c.id;

ALTER TABLE company DROP COLUMN contact;
GRANT UPDATE (contact_name, contact_phone) ON company TO pahuna_app;
