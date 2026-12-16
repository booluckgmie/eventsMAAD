# Vercel Deployment Guide

## Database: MariaDB (`maadxmapevents`, tables `registrations` + `attendees`)

The app connects with `mysql2` using `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD` (and `DB_SSL=true` if the host requires TLS). Create the tables once by running `sql/schema.mariadb.sql` in phpMyAdmin (it only uses `CREATE TABLE IF NOT EXISTS`).

Vercel has no fixed outbound IP, so a cPanel/Plesk database would need Remote MySQL open to any host. Running the app on the same host as the database (Node.js App on cPanel/Plesk, `DB_HOST=localhost`) avoids that.

## Vercel Project Setup

1. Go to [vercel.com/new](https://vercel.com/new) and import this GitHub repo (`booluckgmie/eventsMAAD`), branch `main`.
2. Vercel should auto-detect the `vercel.json` config — no build command needed (it's a Node.js API function, not a static/framework build).
3. Under **Settings → Environment Variables**, add all of the following:

| Variable | Value |
|---|---|
| `DB_HOST` / `DB_PORT` | MariaDB host and port (default `localhost` / `3306`) |
| `DB_NAME` | `maadxmapevents` |
| `DB_USER` / `DB_PASSWORD` | The database user and password |
| `BILLPLZ_API_KEY` | Your Billplz secret key |
| `BILLPLZ_COLLECTION_ID` | *(your MAAD collection ID)* |
| `BILLPLZ_X_SIGNATURE_KEY` | Your Billplz X-Signature key |
| `BILLPLZ_SANDBOX` | `false` for live payments |
| `GMAIL_USER` | Gmail address for sending emails |
| `GMAIL_APP_PASSWORD` | Gmail App Password (not your login password) |
| `EMAIL_FROM_NAME` | e.g. `MAP Events` |
| `EMAIL_REPLY_TO` | Reply-to address |
| `ADMIN_SECRET_KEY` | A long random string — this is your `/admin` dashboard password |
| `KIOSK_PIN` | PIN for the `/checkin` kiosk (optional; without it only the admin key opens the kiosk) |
| `FRONTEND_URL` | Your final production URL, e.g. `https://events.maad.com.my` (used to build Billplz callback/redirect URLs) |
| `EVENT_CAPACITY` | `80` (registration closes at this many delegates) |
| Event overrides | Optional — see `server/event-config.js` for the `EVENT_*`, `CLOSED_PACKAGES` and `WORKSHOP_CAP` vars; defaults are set for the MAAD Lecture 2027 (event text and the lecture fee table; set BANK_* yourself; the fee table is in `server/event-config.js`) |

**None of these should ever be committed to the repo** — they only live in Vercel's encrypted environment variable store.

After adding/changing environment variables, trigger a redeploy (Vercel does **not** apply new env vars to an already-built deployment) — either push a new commit or use **Deployments → ⋯ → Redeploy** on the latest one.

## Seeding / checking data

Set the `DB_*` variables locally (or in `.env`), then:

```bash
npm run db:seed     # demo rows (remove before going live)
npm run db:status   # checks the table layout and prints row counts
```


## Pointing your domain

After the Vercel deployment is live and verified (test a registration end-to-end, check `/admin` and `/checkin`), point `events.maad.com.my` at Vercel:
1. In Vercel, go to **Settings → Domains** and add `events.maad.com.my`.
2. Vercel will show you a CNAME (or A record) to add in cPanel's **Zone Editor** for that subdomain.
3. Once DNS propagates, Vercel auto-issues an SSL certificate.

## Billplz webhook

Update your Billplz collection's callback URL (if not already using `FRONTEND_URL` dynamically) to `https://events.maad.com.my/api/billplz/webhook` once the domain is pointed.
