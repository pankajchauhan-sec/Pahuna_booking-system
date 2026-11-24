-- Printers plugged into a PC (USB or Bluetooth), or any printer installed in Windows, print without a print window:
--   kind 'windows'  a printer installed on the offline edition's PC; the Pahuna server on that PC prints to it by name.
--   kind 'hub'      as before, through the Pahuna Hub (cloud hotels); now to a network address OR to a printer
--                   installed on the Hub's PC (device).
-- device is the printer's name in Windows, as Windows shows it ("TVS RP 3160 Gold", "EPSON TM-T82").
ALTER TABLE printer DROP CONSTRAINT printer_kind_check;
ALTER TABLE printer ADD CONSTRAINT printer_kind_check CHECK (kind IN ('network', 'hub', 'browser', 'windows'));
ALTER TABLE printer ADD COLUMN device text NOT NULL DEFAULT '' CHECK (length(device) <= 120 AND device !~ '[[:cntrl:]]');
ALTER TABLE printer ADD CONSTRAINT printer_target CHECK (
  CASE kind WHEN 'network' THEN address <> '' AND device = ''
            WHEN 'windows' THEN device <> '' AND address = ''
            WHEN 'hub' THEN (address <> '') <> (device <> '')
            ELSE address = '' AND device = '' END) NOT VALID;
-- Rows made before this (a browser printer with an address left over, a hub printer) are checked from now on only.
GRANT UPDATE (device) ON printer TO pahuna_app;

-- What each Hub reports it can print to: the printers installed on its PC (so Admin can pick one from a list).
ALTER TABLE hub_device ADD COLUMN printers jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(printers) = 'array');
ALTER TABLE hub_device ADD COLUMN printers_at timestamptz;
GRANT UPDATE (printers, printers_at) ON hub_device TO pahuna_app;
