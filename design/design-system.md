# Pahuna design system (v0.1)

The single source for how Pahuna looks and behaves. Every screen is built from these parts. The live reference is the **Design system** tab in [prototypes/slice-0/pahuna-s0.html](prototypes/slice-0/pahuna-s0.html). In the product it becomes `packages/ui` and the `/dev/ui` page.

## 1. Principles

1. **Calm under pressure.** The desk on a May Saturday is chaos, so the screen must not be. Quiet surfaces; colour only where it means something (room state, money owed, errors).
2. **Say it like a person.** "Leaving today", not "Due out". "₹2,400 still to collect", not "Balance: 2400.00 Dr".
3. **Hindi is a first-class citizen, not a translation.** Layouts are tested in Hindi first, because Devanagari strings run 10–30% longer and sit taller.
4. **The system does the thinking.** GST rate, SAC, invoice number, place of supply and room-status changes all happen automatically. Staff confirm; they don't calculate.
5. **One primary action per view**, always in the same place: bottom-right on the desk, full-width bottom on phones.
6. **Never colour alone.** Every status is colour + icon + words, so it works in sunlight and for colour-blind staff.

## 2. Tokens

**Palette v2 ("Midnight indigo", 31 Oct 2026)** replaces the original pine green: deep navy menu, indigo-violet brand with a cyan accent, used sparingly so the screens stay calm. Defined as CSS custom properties; Tailwind reads the same variables.

| Token | Light | Dark | Use |
|---|---|---|---|
| `--bg` | `#F5F6FB` | `#090B16` | Page |
| `--surface` | `#FFFFFF` | `#11142A` | Cards, sheets |
| `--ink` / `--muted` | `#11142B` / `#646A86` | `#E8EAF7` / `#979DBE` | Text |
| `--brand` | `#5046E4` | `#A49DFF` | Brand, links, focus, selection |
| `--grad` | `#5046E4 → #7B3FE4 → #0891B2` | `#7C72FF → #9B6BFF → #22D3EE` | Primary buttons only (plus the sign-in page) |
| `--side` | `#0B0D1F` + indigo/cyan glow | `#060815` | Left menu |
| `--vac` | `#127A52` | `#6FD3A6` | Ready (green stays: it means "available", not brand) |
| `--occ` | `#2A5DB0` | `#86A9EA` | Occupied |
| `--due` | `#B86200` | `#F0A64A` | Leaving today, warnings |
| `--arr` | `#B4307D` | `#F29BCB` | Arriving today (moved from violet to magenta so it never looks like the brand) |
| `--dirty` | `#8A5800` | `#E9BC62` | Needs cleaning |
| `--ooo` | `#5F677A` | `#A3AABB` | Out of order |
| `--red` | `#B3261E` | `#F19A91` | Errors, money owed, destructive |

**Logo:** see `design/brand/index.html`. Main logo = Tibari with the doorway lamp. At 32 px or smaller, and for all app icons, use the monogram (Doorway P with a tibari arch). Use the one-colour version on thermal bills.

Charts keep their own validated series colours (`--series-1/2/3`), which are independent of the brand.

**Sign-in pages** are always dark: navy base, slowly drifting aurora light (indigo, violet, cyan), a faint grid, stars and a Himalayan ridge silhouette, with a frosted-glass card. Animations stop under `prefers-reduced-motion`.

Each status colour has a `-soft` background pair. All text/background pairs meet WCAG AA (4.5:1).

**Room-state language is fixed product-wide:** Ready · Occupied · Leaving today · Arriving today · Needs cleaning · Out of order (तैयार · ठहरे हुए · आज जा रहे हैं · आज आ रहे हैं · सफ़ाई बाकी · बंद).

## 3. Type

- **Latin:** Onest (from the demo), with tabular numerals for all money and room numbers.
- **Devanagari:** Mukta (designed to sit with Latin sans at the same size), as the fallback in the same font stack, so mixed text like "Room 204 कमरा" works.
- **Fonts are self-hosted in the product**, not loaded from Google, because local mode has no internet. The prototype uses Google Fonts for convenience.
- Scale (px): 12 · 13 · 15 (body) · 17 · 20 · 24 · 30. Line height 1.5 for Latin and 1.6 when the UI language is Hindi.
- Money: `₹3,900` (Indian grouping `₹1,23,450`), with paise only on documents.

## 4. Spacing, shape, motion

- 4 px base grid: 4 · 8 · 12 · 16 · 20 · 24 · 32.
- Radius: 8 (inputs, chips) · 12 (cards, tiles) · 16 (sheets).
- Touch target ≥ 44 px on phones; desk buttons ≥ 40 px.
- Motion: 150 ms ease-out for drawers and sheets, no decorative animation, and `prefers-reduced-motion` is respected.

## 5. Components

| Component | Rules |
|---|---|
| **Button** | `primary` (one per view), `secondary`, `ghost`, `danger`. Verb-first labels ("Check in", "Collect ₹2,400"). The label carries the amount when money moves. |
| **Field** | Label above, hint below, error replaces the hint. Validate on blur, or live once the value is complete (Aadhaar, GSTIN, phone). Never clear a field on error. |
| **Segmented / chips** | For ≤ 5 options (ID type, meal plan, payment mode). One tap, no dropdown. |
| **Stepper** | − / + for counts (nights, adults). Also accepts typing. |
| **Room tile** | Number (large), state (icon + word), guest or next-step line. Tap → drawer. Hindi tile is tested at 160 px wide. |
| **Drawer** | Right side on desk, bottom sheet on phone. Context + actions for one thing (a room, a booking). |
| **Focus sheet** | Full-height panel for a task (check-in, checkout). Sticky footer with summary + primary action. Shows what's still missing instead of a disabled button with no explanation. |
| **Approval sheet** | The only way to authorise voids/discounts/refunds: reason chips + optional note + manager PIN pad. Identical everywhere, so staff learn it once. |
| **Toast** | Bottom-centre, 5 s, with **Undo** for reversible actions. |
| **Banner** | Connection state: *Offline: changes are saved and will sync*, or in local mode *Local server · last cloud backup 2 h ago*. |
| **Empty state** | One sentence + the action that fills it ("No arrivals today. New booking"). |
| **Task card** (admin) | Problem in words + one button that fixes it. |
| **Live preview** (admin) | Every settings form shows its effect (invoice, KOT slip, rack tile) beside the form. |

## 6. Layout

- **Desk:** top bar (property, business date, connection, language, user/PIN switch), section tabs, content. Designed for **1366×768**, the most common front-desk laptop screen in India; scales up.
- **Admin panel:** left nav (task-named sections), content, live preview column ≥ 1200 px wide; preview moves below the form on smaller screens.
- **Phone apps:** single column, bottom actions, 360 px minimum.

## 7. Keyboard (desk)

`/` search · `W` walk-in · `N` new booking · `Esc` close · type a room number to jump to it · `Enter` confirms the focused primary action.
