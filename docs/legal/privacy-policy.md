**DRAFT, for review by Cynatech's lawyer. Not legal advice.**

# Pahuna Privacy Policy

Version: draft 0.1, 2026-11-12. Not in force until reviewed and published.

This policy explains how **Cynatech** (Dehradun, Uttarakhand) handles personal data:
- **Part A:** on the product site **pahuna.cynatech.in**, including the enquiry form;
- **Part B:** in the **Pahuna service** that hotels, homestays and restaurants use.

It follows the **Digital Personal Data Protection Act, 2023** (DPDP Act) and its rules.

## Who decides what (DPDP roles)

| Data | Who is the Data Fiduciary (decides why and how) | Cynatech's role |
|---|---|---|
| Enquiries from the product site | Cynatech | Data Fiduciary |
| Client account and billing details (owner's name, mobile, email, business details, payments) | Cynatech | Data Fiduciary |
| Guests of a hotel (check-in, IDs, registers, bills) | **The hotel** | **Data Processor**, acting on the hotel's instructions |
| A hotel's staff (names, mobile numbers, roles, sign-ins) | **The hotel** | **Data Processor** |

If you are a hotel guest, **the hotel is responsible for your data**. Please ask the hotel first. We help the hotel answer you.

---

## Part A: the product site and enquiry form

### What we collect
When you fill in the enquiry form: your name, mobile number, email (optional), the property name, town, number of rooms, what you need (rooms, restaurant or both), which edition, a note, and your consent to be called.

Like any web server, ours sees your IP address. We use it only to stop abuse (at most 5 enquiries per connection in 10 minutes) and in short-lived server logs.

### Why
Only to **call you about Pahuna**: to understand your property, suggest a plan and price, and set it up if you want.

### What we don't do
- We **don't sell or share** your details.
- The site has **no analytics, advertising or tracking scripts**.
- The site sets **no cookies**. It stores two small values in your own browser (localStorage): your language choice, and that you have already seen the welcome screen. They never leave your device.
- Fonts come from Google Fonts, so your browser asks Google's servers for them. [Lawyer/Cynatech: decide whether to self-host the fonts and remove this.]

### How long
If you don't become a client, your enquiry is **deleted 12 months after our last contact**. If you become a client, it becomes part of your client record (Part B).

### Your choices
You can ask to see, correct or delete your enquiry at any time, and withdraw your consent to be called: call or WhatsApp **+91 94111 34142** or email **support@cynatech.in**.

---

## Part B: the Pahuna service

### B1. Client account data (Cynatech is the Data Fiduciary)
We keep the owner's and the business's details (name, mobile, email, legal name, GSTIN, address, plan, payments and our invoices) to provide the service, bill for it, support you and meet tax law. Cynatech's own console is used only by Cynatech staff, each with a password and an authenticator code, and every console action is written to an append-only log.

We keep this data while you are a client and afterwards as long as tax and accounting law requires.

### B2. Guest and staff data (Cynatech is the Data Processor)
The hotel decides what to collect. Pahuna is built so the hotel collects as little as possible and keeps it safe:

- **Aadhaar is stored masked only** (`XXXX XXXX 1234`). The number is checked and masked on the screen; the database refuses a full Aadhaar number. A Secure QR scan fills in the form and keeps only the masked number. **Pahuna never stores a photo of an Aadhaar card.**
- **Passport numbers and Form C details** (for foreign guests) are stored **encrypted** with AES-256-GCM, under a data key for each hotel. That key is itself sealed by a master key kept outside the database.
- **ID photos** (driving licence, voter ID, passport page; never Aadhaar) are encrypted, each with its own key. Erasing that key makes the photo unreadable, even in old backups. The owner or a manager can erase a photo when the guest asks.
- **Driving licence and voter ID numbers** keep only their last 4 characters.
- **Retention** is set by the hotel in Admin → Data & privacy. Defaults: **ID photos are erased 30 days after checkout**; **register details are purged after 3 years**. The purge removes the address, father's or husband's name, phone, passport number and Form C, and keeps the guest's name, because it is on GST invoices. It runs by itself every day.
- **Marketing consent** is a separate, unticked choice. The guest can change it any time; the history is kept.
- **Audit logs.** Changes are written to an append-only, hash-chained audit log that can't be edited. Every look at a full passport number, an ID photo or a Form C, and every register download, is recorded in a "who looked at what" log the hotel can read.
- **Staff access** follows each person's role. Removing a person signs them out everywhere.

### B3. Where the data lives
- **Cloud edition:** on servers in **a data centre in India**. [Provider to be named: decision D-09.]
- **Offline edition:** on the **hotel's own PC**. Whenever it is online, it sends a copy of the hotel's records to the cloud, signed by that PC. **Guest secrets never leave the PC:** no passport numbers, no Form C details, no ID photos, and no staff passwords or sessions.

### B4. Backups
- **Offline edition:** a backup every night on the PC, the last **14** kept, plus an optional second copy to another disk or USB drive that the hotel sets up.
- **Cloud edition:** an encrypted database backup every night, kept for [30 daily and 12 monthly copies: to be confirmed in deployment], with a copy stored off the server [storage provider: D-09].

### B5. Who else sees it
- **Cynatech support**, only when the hotel asks for help, through an "Open as client" session: a reason is required, it lasts up to 60 minutes, it is read-only unless a Cynatech admin allows changes, everyone at the hotel sees a banner, and it goes into the hotel's audit log.
- **Sub-processors:** the hosting provider and the backup storage provider (to be named, D-09); and only if the hotel turns on the day-end summary, Meta (WhatsApp Business) and the email provider, which receive the summary numbers, not guest IDs.
- **Police or authorities**, only when the law requires and through the hotel, except where the law requires Cynatech directly.

### B6. Security
Encryption in transit (HTTPS) and of guest secrets at rest; row-level separation so one hotel can never read another's data; passwords stored as Argon2 hashes; sign-in limits and lockouts; secure, HTTP-only session cookies; signed licences and signed updates for the offline edition.

---

## Cookies in the app
The Pahuna app uses **one session cookie** to keep you signed in (HTTP-only, secure). Cynatech's console uses its own session cookie. No advertising or analytics cookies.

## Your rights
Under the DPDP Act you can ask to access, correct or erase your data, withdraw consent, nominate someone, and complain.
- **Guests and hotel staff:** ask the hotel first. We help the hotel answer.
- **Enquiries and clients:** ask Cynatech.

If you are not satisfied, you can complain to the **Data Protection Board of India**.

## Children
Pahuna is for businesses. A hotel may record a child who stays with a parent, as the guest register requires; the hotel handles that under the law.

## Grievance Officer
[Name], Cynatech, Dehradun, Uttarakhand · [email] · +91 94111 34142. We answer within [the time the DPDP rules require].

## Changes
We will post changes here with a new date, and tell clients by email or in the app before they take effect.

---

### Things the lawyer must confirm
- Name and contact of the Grievance Officer, and the reply time required by the DPDP Rules, 2025.
- The fiduciary/processor split, in particular for staff data and for the cloud copy of an offline hotel.
- Whether Google Fonts on the site needs disclosure or should be self-hosted.
- Whether the policy must also be offered in Hindi (and other Eighth Schedule languages) for the notice requirements.
- Cloud backup retention numbers once deployment fixes them.
- Wording for data shared with police and the FRRO.
