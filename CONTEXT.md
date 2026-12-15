# Project context: MAAD events (events.maad.com.my)

Last updated 2026-12-15. Keep this file free of secrets and personal data.

## Purpose
Registration, payment and check-in for MAAD events, starting with the **MAAD Lecture Series 2027,
"Under the Prostheses: Fixed and Removable"**, Saturday 9 January 2027, Wisma MDA, Petaling Jaya (9.00 am to 4.15 pm).
Event page URL: `https://events.maad.com.my/4821` (4-digit code from `EVENT_CODE`; admin at `/admin`).

## What is in this repo
| Path | What it is |
|---|---|
| repo root | Express app (`server/`, `registration.html`, `admin.html`) running on events.maad.com.my. Uses MariaDB database `maadxmapevents`, table `registrations` (schema in `sql/schema.mariadb.sql`). Copied from the MAP event system; its data layer was later ported to MariaDB and its text changed to the MAAD Lecture 2027 details in other commits. |
| `maad-lecture-2027/` | Standalone lecture-series site, admin dashboard and API (MariaDB tables `lec_registrations`, `lec_attendees`). Not used by the root app. Run with `server.js` on cPanel or on Vercel. |
| `artifact-preview/` | Exact copy of the published claude.ai preview of that site and its admin page (demo data, no backend). |

## Event facts (from the posters)
- Programme: 9.00 registration; 9.25 welcome (Dr. Ibrahim Shahruddin, MAAD President); 9.30 Lecture 1 (Dr. Schzanne Choo);
  10.30 Lecture 2 (Dr. Nor Atika Md Ashar); 11.30 break; 11.45 Lecture 3 (Dr. Tan Khang Lin); 12.15 lunch;
  1.15 hands-on workshop (intraoral scanning, digital design, 3D printing); 4.15 closing.
- Workshop capacity: 10.
- Fees (RM, MAAD member / non-member): UG or GAP lecture 80 / 100, lecture + workshop 200 / 250.
  PG or GDP lecture 100 / 150, lecture + workshop 200 / 250. MDSA member (must register as MAAD member) lecture 50, lecture + workshop 200.

## Decisions
- MAAD data stays out of the MAP databases. The MAP Supabase project was only read, never written.
- Billplz must be MAAD's own account. No fallback to another organisation's collection.
- The lecture-series API recomputes prices on the server; the browser only displays them.
- Workshop seats are capped under a MariaDB named lock (`GET_LOCK`).
- The event page is `/{EVENT_CODE}`; other 4-digit paths return 404. New events were discussed to get a random 4-digit
  code, but multi-event support is not built.
- Slips are limited to 3MB (base64 in JSON; Vercel's request limit is 4.5MB).
- Personal data is never committed. The MMID 2027 registration export lives in the eventsMAP repo (de-identified only).

## Environment variables (set on the host, never in the repo)
- Database: `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD` (root app uses its own `.env`; see README).
- Billplz: `BILLPLZ_API_KEY`, `BILLPLZ_COLLECTION_ID`, `BILLPLZ_X_SIGNATURE_KEY`, `BILLPLZ_SANDBOX`, `FRONTEND_URL`.
- Site: `ADMIN_KEY` (lecture site) or `ADMIN_SECRET_KEY` (root app), `EVENT_CODE`, `SITE_URL`, `EVENT_EMAIL`.
- Bank for manual transfer: `BANK_NAME`, `BANK_ACCOUNT_NAME`, `BANK_ACCOUNT_NUMBER`, `BANK_BRANCH`, `BANK_SWIFT`.
- Email: `RESEND_API_KEY` and `EVENT_FROM_EMAIL` (lecture site).

## Status and open items
- Done: lecture-series site and admin, MariaDB port, tested locally against MariaDB 10.11 with a mock Billplz
  (register, receipt review, check-in, signed callback, 10-seat cap under 12 parallel sign-ups).
- Done: `/4821` route in the root app, pushed. The live site still returned `Cannot GET /4821` on 2026-12-15 until it is redeployed.
- Needed from MAAD: Billplz API key, collection ID and X Signature key; bank details and contact email
  (the root app still defaults to the original organisation's bank account and email); Resend sender.
- Not tested: real Billplz, real Resend, a production deploy.
- Open question: which app should serve events.maad.com.my long term, the root app or `maad-lecture-2027/`.
