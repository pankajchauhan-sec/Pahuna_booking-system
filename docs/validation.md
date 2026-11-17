# Input validation: the reference (S14)

Pahuna checks every value the same way wherever someone types it: the web app (which is also what the offline Windows .exe and the Android app show), the API, the Excel import, the Android first screen and the offline CLI. Phones, the Hub and scripts call the API directly, so **the server refuses everything the screens refuse**.

## How it fits together

| Layer | Where | What it does |
|---|---|---|
| Rules | `packages/domain/src/validation.ts` | Pure functions (`checkMobile`, `checkRupees`, …). Each returns `{ ok, value }` or `{ ok: false, code }`. `RULE_MESSAGES` holds every message in English and Hindi. |
| Server | the same file: `zMobile`, `zPersonName`, `zPaise`, `zDay`, `zRule(check)` … | The zod schemas in `packages/domain/src/*.ts` and in the controllers use these. `parse()` in `apps/api/src/common.ts` answers `422 invalid_input` with `fields: { "guest.phone": "Enter a 10-digit mobile number…" }`. |
| Web | `apps/web/src/ui/form.tsx` | `useForm`, `FormField`, and inputs that only accept what the rule allows: `PhoneInput`, `MoneyInput`, `IntInput`, `EmailInput`, `CodeInput` (GSTIN / PAN), `TextInput`, `NoteInput`. |
| Android shell | `apps/mobile/www/index.html` | `checkAddress`, a copy of `checkServerAddress`. A domain test runs both on the same inputs, so they can't drift. |
| Offline CLI | `apps/offline/src/cli.ts` | The activation key is checked before anything is sent to the cloud. The owner password uses `checkPassword`. Folders given to `backup-copy` and `update` must exist. |
| Excel import | `packages/domain/src/golive.ts` | Room rates are capped at `ROOM_RATE_MAX_PAISE`, menu prices at `MENU_PRICE_MAX_PAISE`, and room numbers use `ROOM_NO_RE`. These are the same limits as the forms. |

### How a form behaves

- The keyboard matches the field: `inputmode` numeric, decimal or email, with `maxLength` and `autocomplete` set.
- **Typing is filtered.**
  - A phone field takes digits only, stops at 10 and shows them as `98370 10001`. A pasted `+91 98370-10001` or `098370 10001` becomes the same 10 digits.
  - A money field takes digits and one decimal point, at most two decimals.
  - A quantity field takes digits only.
- **Errors appear once you leave a field, or when you press the button.**
  - The error replaces the hint under the field. It is linked to the field with `aria-describedby`, the field is marked `aria-invalid`, and it shows in the person's language.
- **The button never sends an invalid form.**
  - Pressing it shows every error and moves focus to the first bad field.
  - Errors the server finds come back per field (`f.fromServer(e)`). The server's English rule messages are translated back into Hindi.

## Shared rules

| Rule | Function / zod | Accepts | Refuses |
|---|---|---|---|
| Indian mobile | `checkMobile`, `typeMobile`, `showMobile`, `zMobile`, `zOptionalMobile` | 10 digits starting 6–9; drops spaces, dashes, a leading +91, 91 or 0 | 9 or 11 digits, a first digit of 0–5, letters |
| Person name | `checkPersonName`, `zPersonName(max)` | 2–80 characters (60 for staff and console users); letters in any script (Devanagari vowel signs included), spaces, `.` `'` `-`; spaces tidied | digits (any script), other symbols, a single letter |
| Email | `checkEmail`, `zEmail`, `zOptionalEmail` | a complete address, at most 120 characters, lower-cased | `name@`, `name@host`, spaces |
| GSTIN | `checkGstin`, `zGstin`, `zOptionalGstin` | 15 characters with a valid state code and check character (reuses `isValidGstin`) | anything else |
| PAN | `checkPan` | `ABCPE1234F`, with the 4th letter showing the holder type | other shapes (no PAN field in the product yet) |
| PIN code | `checkPinCode`, `zPinCode` | 6 digits, not starting with 0 | 5 or 7 digits, a leading 0 (no PIN code field yet; addresses are free text) |
| Aadhaar | `checkAadhaar` (reuses Verhoeff); the API only ever receives the masked form (`MASKED_ID_RE`) | 12 digits, first digit 2–9, Verhoeff | the full number is never sent or kept |
| Passport | `checkPassportNo` (same as `PASSPORT_NO_RE`) | 6–12 letters and digits | |
| Money | `checkRupees({min, max, allowZero})`, `typeRupees`, `zPaise(min, max)` | rupees with at most 2 decimals, never negative; ₹1 to ₹10,00,000 per line or payment by default | 0 (unless allowed), negatives, `10.555`, `1e5`, over the maximum |
| Room rate | `ROOM_RATE_MAX_PAISE` | ₹1 to ₹5,00,000 a night (confirmed by the owner, D-95) | |
| Menu price | `MENU_PRICE_MAX_PAISE` | ₹1 to ₹1,00,000 | |
| Credit limit / company payment | `BIG_MONEY_MAX_PAISE` | ₹0 to ₹1,00,00,000 | |
| Quantity | `checkInt`, `zQty(min, max)` | whole numbers 1–99 | `1.5`, `0`, `100` |
| Percent | `checkPercent(min, max)` | discount 0–100 and service charge 0–10 (`SERVICE_CHARGE_MAX_PCT`), at most 2 decimals; stored as basis points | |
| GST rate | `isGstSlab`, `zGstRateBp` | 0, 5, 12, 18, 28, 40% | other rates (rates come from the tax rules, not typed) |
| Room number | `checkRoomNo`, `zRoomNo`, `parseRoomNumbers` | `101`, `G1`, `A12`, `12B`; trimmed, capitals | `Room 1` |
| Table / short label | `checkLabel(max)`, `zLabel(12)` | trimmed, inner spaces tidied, 1–12 characters | |
| Notes | `checkText(max, min)`, `zText` | trimmed, a limit per field (reasons 3–200, notes ≤300, the KOT note ≤80, the console note ≤2000) | |
| Dates | `isRealDate`, `checkDate`, `zDay` | a real calendar date `YYYY-MM-DD` from 1900 to 2199 | `2027-02-29`, `2026-06-31` |
| Stay | `checkStayDates` | departure after arrival, at most 365 nights (walk-ins and bookings are limited further, to 30 nights at a time) | |
| Date range | `checkDateRange` | `to` on or after `from` | |
| Date of birth | `checkBirthDate(today, minAge, maxAge)` | not in the future, age 0–120 | |
| Past date | `checkPastDate` | issue dates and arrival in India: not after today | |
| Booking arrival | `checkArrival(today)`, `latestArrival`, `BOOKING_HORIZON_DAYS` | today or later, at most 365 days ahead (D-95); walk-ins arrive today | tomorrow + 1 year |
| Invoice prefix | `checkInvoicePrefix`, `zInvoicePrefix` | 1–5 capital letters (D-31) | |
| Slug | `checkSlug`, `zSlug` | 3–30 characters: lower-case letters, digits and dashes; not a reserved name | |
| Counter PIN | `checkNewPin`, `isTrivialPin` (moved here from `golive.ts`) | 4–6 digits | 1111, 1234, 1212, 123321 and the like |
| Password | `checkPassword`, `zPassword` (same policy as `NewPassword`) | 8–128 characters, not only digits | |
| Printer address | `checkPrinterAddress`, `zOptionalPrinterAddress` | IPv4 with each part 0–255, optional port 1–65535 | `192.168.1.300`, `:70000`; a network printer must have one |
| Server address | `checkServerAddress` (Android shell) | IPv4 or a host name like `name.cynatech.in`, optional port; `http(s)://` and a trailing `/` are dropped | `hotel`, `999.1.1.1`, spaces, paths |
| UPI ID | `checkUpi` | `name@bank` | spaces; over 100 characters before the `@` |
| Time | `checkTime` | `HH:MM` in 24-hour time | |
| Logo URL | `checkUrl`, `zOptionalUrl` | http or https, at most 300 characters | `javascript:`, `ftp:` |

## Fields, by screen

Every row uses a kit input and a shared rule on the screen, and the matching zod field on the server. **The field name is the API path,** so the server's errors land on the right field.

### Front desk and billing

| Screen | Field (API path) | Input | Rule | Endpoint and schema |
|---|---|---|---|---|
| Walk-in / booked check-in | `guest.phone` | PhoneInput | checkMobile | `POST /desk/walk-in` WalkInInput (MobileNumber = zMobile) |
| | `guest.name` | TextInput 80 | checkPersonName | WalkInInput, ArrivalCheckInInput (zPersonName) |
| | `guest.city` | TextInput 60 | checkText(60) | max 60 |
| | nights, adults, children, plan, advance | Stepper / Chip / Seg | bounded | Count 1–30 / 1–12 / 0–12; advance Amount |
| ID (check-in and companions) | `idProof.masked` (typed Aadhaar or QR) | numeric input | checkAadhaar | IdProof.masked (MASKED_ID_RE) |
| | `idProof.passport.number` / expires | capitals input / date | checkPassportNo / checkDate | PASSPORT_NO_RE / zDay |
| | licence / voter number | capitals input 20 | 5–20 letters or digits | IdProof.masked |
| Register details | `registration.comingFrom`, `goingTo`, `careOf`, `address` | TextInput | checkText 60 / 80 / 200 | RegistrationInput |
| | `registration.birthYear` | IntInput 4 | year in the last 120 years | refine: ≤ this year, ≥ this year − 120 |
| Form C | `formC.birthDate` | date | checkBirthDate | FormCInput superRefine (not in the future, age 0–120) |
| | `passportIssuedOn`, `arrivedIndiaOn`, `visaIssuedOn` | date | checkPastDate | not after today |
| | `visaExpires` | date | checkDate; must be after the issue date | refine |
| | `visaNumber` | capitals input 20 | checkText | letters, digits, `/` and `-` |
| | `contactIndia` | IndianPhoneInput | optional checkIndianPhone (a mobile, or a landline with its STD code) | zOptionalIndianPhone |
| | `passportIssuedAt`, `portOfArrival`, `arrivedFrom`, `nextDestination`, `addressAbroad` | TextInput | checkText 60 / 60 / 80 / 80 / 5–200 | FormCInput |
| Companions | `name`, `age` | TextInput / IntInput | checkPersonName / 0–120, child under 18 | CompanionInput |
| Folio: charge | `description`, `quantity`, `unitPaise` | TextInput 60 / IntInput / MoneyInput | checkText / 1–99 / ₹1–₹10L | ChargeInput; quantity × price ≤ ₹10L |
| Folio: payment | `amountPaise` | MoneyInput | ₹1–₹10L | PaymentInput (zPaise) |
| Folio: undo, move | `reason` | TextInput 200 | 3–200 | Reason |
| Folio: discount | `amountPaise` (₹ or %), `reason` | MoneyInput / percent | ≤ the base; 0–100% | DiscountInput |
| Checkout: bill to company | `billTo.gstin`, `name`, `address` | CodeInput / TextInput | checkGstin / 2–100 / ≤200 | BillTo |
| Out of order | `reason` | TextInput 120 | 3–120 | OutOfOrderInput |
| Cash shift | `openingPaise` | MoneyInput | ₹0–₹10L | ShiftOpenInput |
| | `counts[note]`, `note` | digits 4 / TextInput 200 | 0–9,999 / ≤200 | Counts, ShiftCloseInput |
| Companies | `name`, `gstin`, `address` | TextInput / CodeInput | 2–100 / optional GSTIN / ≤200 | CompanyInput (zText, GSTIN checksum) |
| | `contactName`, `contactPhone` (both needed, D-95) | TextInput / IndianPhoneInput | checkPersonName / checkIndianPhone | CompanyInput (zPersonName, zIndianPhone) |
| | `creditLimitPaise`, `tdsBp` | MoneyInput / percent | ₹0–₹1 crore / 0–30% | CompanyInput |
| Company payment | `amountPaise`, `tdsPaise`, `reference` | MoneyInput / TextInput 60 | ₹0–₹1 crore, together more than 0 | CompanyPaymentInput |
| Tally | `company`, `ledgers.*` | TextInput 100 | checkText | TallyInput |
| Send invoice | `to` | EmailInput | checkEmail | EmailInvoiceInput |
| Housekeeping issue | `note` | NoteInput 200 | 3–200 | Issue |
| Form C submitted | `frroRef` | capitals input 40 | ≤40 | max 40 |

### Bookings, guests and restaurant

| Screen | Field (API path) | Input | Rule | Endpoint and schema |
|---|---|---|---|---|
| New booking | `arrival` + nights | date + Stepper | checkArrival (today to today + 365), checkStayDates (30) | `POST /bookings` NewBookingInput (zDay, 1–30) |
| | `guest.phone` / `guest.name` / `guest.city` | PhoneInput / TextInput | checkMobile / checkPersonName / ≤60 | zMobile / zPersonName |
| | `otaRef`, `note` | TextInput 40 / 300 | checkText | max 40 / 300 |
| | `advance.amountPaise` | MoneyInput | optional ₹1–₹10L | PaymentInput |
| Change dates | `arrival`, nights | date, Stepper | as above | StayDatesInput (zDay) |
| Cancel / no-show | `reason` | TextInput 200 | 3–200 | CancelInput |
| POS order | kitchen note (`text`) | input 80 | ≤80 | OrderLineInput.text |
| | qty | Stepper 0–99 | bounded | 1–99 |
| POS discount | `amountPaise` (%), `reason` | percent input / TextInput | 0–100%, at least ₹1 / 3–200 | PosDiscountInput |
| POS bill | `customer.name`, `customer.gstin` | TextInput 60 / CodeInput 15 | ≤60 / optional GSTIN | SettleInput.customer (zText, zOptionalGstin) |
| POS settle | `payments.cash / upi / card` | MoneyInput | optional ₹ amounts, sum = total | SettleInput.payments (zPaise 1 paisa – ₹10L) |
| POS refund | qty, `reason` | Stepper / TextInput | ≤ remaining / 3–200 | PosRefundInput |
| New order (phones, Hub) | `phone`, `guestName` | — | — | NewOrderInput: zOptionalMobile, zText(60) |
| Manager approval | `pin` | password, numeric | 4–6 digits | ApprovalInput |
| PIN switch | PinPad | keypad | 4–6 digits | PinInput |

### Admin, setup, profile and sign-in

| Screen | Field (API path) | Input | Rule | Endpoint and schema |
|---|---|---|---|---|
| Room type | `nameEn`, `nameHi` | TextInput 40 | 2–40 / ≤40 | RoomTypeInput |
| | `rates.EP / CP / MAP` | MoneyInput | ₹1–₹5,00,000 (CP and MAP optional) | RoomTypeInput.rates (RoomRate) |
| Add rooms | `numbers`, `floor` | input / TextInput 12 | parseRoomNumbers / ≤12 | AddRoomsInput |
| Desk settings | `upiVpa`, `checkoutTime` | input / time | checkUpi / checkTime | DeskSettingsInput (zRule(checkUpi)) |
| Menu category, station, outlet | `nameEn`, `nameHi` | TextInput 60 | 2–60 / ≤60 | CategoryInput, StationInput, OutletSettingsInput |
| Menu item | `pricePaise`, `shortCode`, `notes` | MoneyInput / CodeInput 6 / TextInput | ₹1–₹1L / A–Z 0–9 / ≤12 notes | MenuItemInput |
| Tables | `name`, `area`, `seats` | TextInput 12 / 30 / IntInput | checkLabel(12) / ≤30 / 1–30 | TableInput (zLabel, zText) |
| Printers | `name`, `address` | TextInput / input | 2–60 / checkPrinterAddress (required for network) | PrinterInput (zOptionalPrinterAddress + refine) |
| Outlet | `prefix`, `serviceChargeBp` | A–Z input 5 / percent | checkInvoicePrefix / 0–10% | OutletSettingsInput |
| Controls | `discountPctDesk`, `cashTolerancePaise` | IntInput / MoneyInput | 0–100 / ₹0–₹1L | `POST /admin/controls` (zQty, zPaise) |
| Day-end summary | `phones[]`, `emails[]` | lists | each checkMobile / checkEmail, at most 5 | SummaryInput (z.array(zMobile/zEmail).max(5)) |
| Data & privacy | `idImageDays`, `registerYears` | IntInput | 1–365 / 1–10 | PrivacySettingsInput |
| Ask Cynatech to change details | `changes.*`, `note` | TextInput / CodeInput | as identity fields; logo checkUrl | RequestInput / IdentityFields |
| Staff: add a person | `name`, `mobile` | TextInput 60 / PhoneInput | checkPersonName(60) / checkMobile | AddStaffInput (zPersonName(60), zMobile) |
| Invite / reset / profile password | `password`, again | password 128 | checkPassword, the same twice | NewPassword |
| Profile PIN | PinPad | keypad | checkNewPin | NewPin |
| Sign-in | `id`, `password` | mobile or email (digits shown as 98370 10001) | parseLoginId | LoginInput |
| PC reset | `code`, password | capitals input | isResetCodeShape / checkPassword | `/auth/pc-reset` |
| Setup wizard | uses the room-type, room, outlet, table, station, menu and printer forms above | | | |
| Excel import | every row | file | checkRoomSheet / checkMenuSheet with the same limits | ImportInput |
| Pairing link | token | none | `[A-Za-z0-9_-]{20,100}` | `/auth/pair` |

### Cynatech console

| Screen | Field (API path) | Input | Rule | Endpoint and schema |
|---|---|---|---|---|
| New client, step 1 | `name`, `legalName`, `address`, `city` | TextInput | 2–80 / 2–120 / ≤300 / ≤80 | NewClientInput (IdentityFields) |
| | `gstin`, `invoicePrefix`, `slug` | CodeInput / A–Z / a–z 0–9 - | checkGstin (with regime) / checkInvoicePrefix / checkSlug | isValidGstin, identityProblem, isValidSlug |
| New client, step 2 | `validUntil` | date | checkDate | zDay |
| New client, step 3 | `owner.name`, `owner.mobile`, `owner.email` | TextInput 60 / PhoneInput / EmailInput | checkPersonName / checkMobile / optional checkEmail | zPersonName(60), zMobile, zOptionalEmail |
| Payment | `amountPaise`, `reference`, `from`, `to`, `note` | MoneyInput / TextInput / date | ₹1–₹10L / ≤80 / dates in order / ≤300 | PaymentInput (zDay, to ≥ from) |
| Identity | `fields.*` | as step 1; logo checkUrl | | IdentityFields (zOptionalUrl: http/https only) |
| Reason dialogs (suspend, revoke, move PC, reset…) | `reason` | NoteInput 300 | 5–300 | `reason` |
| Support | `reason` | NoteInput 300 | 5–300 | SupportInput |
| Announcements | `en`, `hi`, `until` | NoteInput 300 / date | 3–300 / ≤300 / checkDate | AnnounceInput (zDay) |
| Console users | `name`, `email` | TextInput 60 / EmailInput | checkPersonName(60) / checkEmail | UserInput (zPersonName(60), zEmail) |
| Plans & pricing | `monthlyPaise`, `yearlyMonths` | MoneyInput / IntInput | ₹0–₹10L / 1–12 | PriceInput |
| Releases | `version`, `hash`, `releasedOn`, `notes` | inputs / date / NoteInput | x.y.z / 64 hex / checkPastDate / ≤500 | ReleaseInput |
| Console sign-in | `email`, `password`, `code` | EmailInput / password / 6 digits | | LoginInput |

### Outside the web app

| Where | Field | Rule |
|---|---|---|
| Android first screen | hotel address | checkAddress, the same as checkServerAddress. Inline error in English or Hindi, focus returns to the field. A QR that isn't a Pahuna link says so. |
| Offline CLI `activate` | key | isValidKey before the cloud is called. The key is shown back in the `PHN-XXXX-…` form. |
| | owner password | checkPassword, typed twice, at most 5 tries |
| Offline CLI `backup-copy`, `update` | folder | must be a folder this PC can see |
| Purchase enquiry (`POST /enquiry`, from the website) | name, phone, email | zPersonName, zMobile, zOptionalEmail. The site's own form is in `apps/site`. |

## API endpoints tightened in S14

- **Dates:** every query or body date that was a bare `\d{4}-\d{2}-\d{2}` regex is now `zDay`. That covers audit, documents, bookings, controls, registers, reports, the POS day and the console.
- **People and contact:**
  - Person names everywhere use `zPersonName`: guests, companions, staff, the new client's owner, console users, enquiries.
  - Mobiles everywhere use `zMobile`: the day-end summary list, enquiries, a POS order's phone. Form C's contact in India also takes a landline with its STD code (D-95: a foreign guest often gives the hotel's or a host's landline).
  - Emails use `zEmail`: the day-end summary, console users, the new client's owner.
- **Money:**
  - Every amount uses `zPaise`; room rates are capped at ₹5,00,000.
  - A POS settle payment has a maximum now.
  - A folio charge's quantity × price is capped at ₹10,00,000.
- **Identity numbers and addresses:**
  - The GSTIN on a POS bill is checked against its checksum.
  - Printer IP octets and ports are checked, and a network printer needs an address.
  - A logo URL must be http or https.
  - A UPI ID has a length limit.
- **Form C and the register:**
  - Form C: the date of birth is checked against the age range, issue and arrival dates can't be in the future, the visa expires after it was issued, and the visa number is letters and digits only.
  - Register: the birth year can't be in the future.
- **Restaurant tables:** names and areas are trimmed and inner spaces tidied.
- **Controls:** discount % and cash tolerance carry plain per-field messages.

No database constraint was added. Every check is in zod, so existing data, including the demo data, is untouched.

## Still loose, on purpose

- **Release version, hash and the 2FA code** keep their own checks. No other field uses them.
- **Room numbers when adding many** (`101-108`) keep `parseRoomNumbers`'s specific English messages.
- **Search boxes and date-range filters** are never saved. They only have a length limit, or use the calendar.
