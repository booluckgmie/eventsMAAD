# MAAD Lecture Series 2027 — registration site, admin dashboard and API

*Under the Prostheses: Fixed and Removable* · Saturday, 9 January 2027 · Wisma MDA, Petaling Jaya

```
public/index.html      Public registration site (also runs in "preview mode" with no backend)
public/admin.html      Operations dashboard at /admin (needs ADMIN_KEY)
api/[...path].js       All /api/* routes
api/_db.js             MariaDB/MySQL connection (mysql2)
api/_config.js         Event details + fee table (server is the source of truth for prices)
db/schema.mysql.sql    Tables lec_registrations and lec_attendees (MariaDB 10.5 / MySQL 8)
server.js              Standalone Node server for cPanel hosting (not used on Vercel)
.env.example           Every environment variable the project reads
```

## 1. Database (MariaDB on MAAD hosting)
1. In cPanel > MySQL Databases, create a database and a dedicated user (or reuse `maadxmapevents`; the tables are prefixed `lec_` and do not touch the JSC `registrations` table).
2. phpMyAdmin > SQL tab > paste `db/schema.mysql.sql` > Go.
3. Put the host, name, user and password in `DB_*`.

## 2. Run it
**On cPanel (recommended, DB is localhost):** Setup Node.js App, application root = this folder, startup file `server.js`, add the variables from `.env.example`, run NPM Install.

**On Vercel:** import the repo with Root Directory `maad-lecture-2027` and add the same variables. Vercel has no fixed IPs, so the cPanel DB must allow remote connections from anywhere (Remote MySQL `%`), which is weak. Prefer cPanel, or a managed DB that supports Vercel.

## 3. Billplz (MAAD's own account)
Use MAAD's Billplz account, not the MAP/JSC one, so payments settle to MAAD's bank. Create a collection, then set `BILLPLZ_API_KEY`, `BILLPLZ_COLLECTION_ID` and `BILLPLZ_XSIGNATURE_KEY` (steps are in `.env.example`). Test on the sandbox base URL first. The callback URL is sent with each bill as `SITE_URL/api/billplz/callback`.

## 4. Event URL
The event page is `SITE_URL/{EVENT_CODE}`, for example `https://events.maad.com.my/4821`. Set `EVENT_CODE` to any 4 digits. With `server.js` the root `/` and any other code return 404. The admin stays at `/admin`. On Vercel any 4-digit path shows the page (the rewrite cannot read the env variable), so use `server.js` if the code must be enforced.

## 5. Other
Resend: verify the sender domain used in `EVENT_FROM_EMAIL`. Open `/admin` and enter `ADMIN_KEY`.

## How it behaves
- Prices are recomputed on the server from `api/_config.js`; the browser cannot change them.
- Workshop capacity (10) is enforced in the API under a MariaDB named lock (`GET_LOCK`), so two people cannot take the last seat.
- Online payments: a Billplz bill is created, the delegate is redirected, and the signed Billplz callback marks the registration paid and emails the QR ticket. Admin → Verify re-checks a stuck bill.
- Bank transfers: the slip (JPG/PNG/WEBP/PDF, **max 3MB** because Vercel limits request bodies to 4.5MB) is stored in the database; admin approves or rejects it. Approval emails the ticket.
- The database is only reachable with the server-side credentials; the browser never talks to it.

## Things to know
- Pricing, MDSA rate and workshop cap are taken from the posters. Change `FEES` / `WORKSHOP_CAP` in `api/_config.js` if they change.
- There is no group (5 pax) option because no group fees were provided.
- Receipts are kept as base64 text in a LONGTEXT column. Fine for a one-day event.
- Check-in is a button per delegate in the Tickets dialog; there is no camera scanner yet.
- The original MAP admin page had a "Site usage" panel using the Vercel Analytics API. It is not included. Enable Vercel Web Analytics in the dashboard; the public page already loads its script.
