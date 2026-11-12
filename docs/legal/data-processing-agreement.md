**DRAFT, for review by Cynatech's lawyer. Not legal advice.**

# Data Processing Agreement (Pahuna)

Version: draft 0.1, 2026-11-12. Not in force until reviewed and signed.

Between:
- **[Hotel legal name]**, [address], GSTIN [ ] ("the Hotel"), the **Data Fiduciary**; and
- **Cynatech**, [legal name and address], Dehradun, Uttarakhand ("Cynatech"), the **Data Processor**.

This agreement is part of the Pahuna [Terms of Service](terms-of-service.md). It sets how Cynatech processes personal data for the Hotel under the **Digital Personal Data Protection Act, 2023** and its rules.

## 1. Subject matter and duration
Cynatech provides the Pahuna software and service (cloud edition, or the offline edition with its cloud sync). This agreement lasts as long as the subscription, plus the export and deletion period in section 12.

## 2. Categories of data principals and data
| Who | Data |
|---|---|
| Guests | Name, mobile, email, address and city, nationality, gender, age or year of birth, father's or husband's name, coming from / going to, purpose of visit, companions; ID type with masked number (Aadhaar masked only; licence and voter ID last 4); passport number, visa and Form C details for foreign guests (encrypted); ID photos except Aadhaar (encrypted); stays, bills, payments; marketing consent |
| Restaurant customers | Name, mobile and GSTIN when given for a bill |
| Company clients | Company name, GSTIN, contact, account statement |
| Hotel staff | Name, mobile, email, role, PIN and password hashes, paired phones, sign-in and activity records |

## 3. Purposes
Only to provide Pahuna to the Hotel: check-in and check-out, bookings, registers and Form C preparation, housekeeping, restaurant orders, GST invoices and credit notes, reports and exports, the owner's summary, backups, sync, support and security. Cynatech does **not** use this data for its own purposes, for marketing, or to train anything, and does not sell it.

## 4. Instructions
Cynatech processes the data only on the Hotel's documented instructions: this agreement, the Hotel's settings in Pahuna (for example retention in Admin → Data & privacy), and written requests. Cynatech tells the Hotel if an instruction appears to break the law.

## 5. Confidentiality
Every Cynatech person with access is bound by confidentiality. Access to the console is by named account with a password and an authenticator code, with a role (admin, support, sales). Every console action is written to an append-only log.

## 6. Security measures
What Pahuna does today:
- **Separation of hotels:** row-level security in PostgreSQL; the application's database role can't bypass it or delete rows.
- **Aadhaar:** masked only (`XXXX XXXX 1234`); the database refuses a full number; never a photo.
- **Encryption at rest:** passport numbers and Form C with AES-256-GCM under a per-hotel data key sealed by a master key held outside the database; each ID photo under its own key, so erasing the key makes it unreadable in backups too.
- **Encryption in transit:** HTTPS on the cloud.
- **Passwords:** Argon2id hashes; sign-in rate limits and lockouts; HTTP-only secure session cookies.
- **Audit:** an append-only, hash-chained audit log; a "who looked at what" log for passport numbers, ID photos, Form C and register downloads; invoices and folio lines can't be changed or deleted.
- **Approvals:** sensitive corrections need a manager's PIN, and are recorded.
- **Offline edition:** guest secrets and staff credentials never leave the Hotel's PC; signed licence and updates; the app checks its own files.
- **Backups:** offline, nightly on the PC (14 kept) plus the Hotel's own second copy; cloud, nightly encrypted backups with an off-site copy and restore tests.
- **Retention:** automatic erasure of ID photos and purge of register details on the Hotel's schedule.

## 7. Sub-processors
The Hotel authorises these sub-processors:
| Sub-processor | What for | When |
|---|---|---|
| [Hosting provider, India region: D-09] | Cloud servers | Always (cloud edition; cloud copy of the offline edition) |
| [Off-site backup storage: D-09] | Encrypted backup copies | Always |
| Meta Platforms (WhatsApp Business) | Day-end summary to the owner | Only if the Hotel turns it on |
| [Email provider] | Day-end summary by email | Only if the Hotel turns it on |

The day-end summary carries the day's numbers, not guest IDs. Cynatech tells the Hotel at least 30 days before adding or changing a sub-processor; the Hotel can object.

## 8. Support access
Cynatech staff see the Hotel's screens only through an **"Open as client" session**: a reason is required; 30 minutes by default, up to 60; read-only unless a Cynatech admin allows changes; a banner is shown to everyone signed in at the Hotel; recorded in the Hotel's own audit log under the agent's name. For an offline hotel the session opens the synced cloud copy, which holds no guest secrets.

## 9. Personal data breach
Cynatech tells the Hotel **without undue delay** after becoming aware of a breach affecting the Hotel's data, and in any case within **[time to be confirmed against the DPDP Rules, 2025]**, with what happened, the data and people affected, what was done and what the Hotel should do. Cynatech helps the Hotel inform the Data Protection Board and the affected people.

## 10. Data principals' requests
Cynatech helps the Hotel answer requests to access, correct or erase data, using the tools in Pahuna (guest profile, consent history, photo erasure, retention settings, register exports). Requests that reach Cynatech directly are passed to the Hotel.

## 11. Audits
Cynatech gives the Hotel, on reasonable request, the information needed to show it meets this agreement. The Hotel's own audit and access logs are readable in Admin → Data & privacy. On-site audits: by agreement, at the Hotel's cost, not more than once a year.

## 12. Return and deletion
When the subscription ends, the Hotel can export its data for [90] days (view-only sign-in, exports, or a full export on request). Then Cynatech deletes the Hotel's data from the cloud and lets backups expire on their normal cycle, unless the law requires keeping something. Offline edition: the data stays on the Hotel's PC; Cynatech deletes the cloud copy the same way.

## 13. Liability
As in the Terms of Service.

Signed for the Hotel: ____________ Date: ______
Signed for Cynatech: ____________ Date: ______

---

### Things the lawyer must confirm
- The breach notification time to the Hotel, against the DPDP Rules, 2025 (the Board and data principals must be told by the Fiduciary).
- Whether sub-processor objection and the 30-day notice are workable.
- Whether a signed DPA is needed per hotel or acceptance online is enough.
- The deletion period after termination and the backup expiry wording.
- Treatment of companions and children in the guest register.
