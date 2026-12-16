// server/event-config.js
// ─────────────────────────────────────────────────────────────
// SINGLE SOURCE OF TRUTH — all event values live here.
// Change .env → restart → entire system updates.
// Never hardcode event data in routes, emails, or frontend.
// ─────────────────────────────────────────────────────────────
'use strict';

const config = {

  // ── Identity ────────────────────────────────────────────────
  name:      process.env.EVENT_NAME    || 'Under the Prostheses: Fixed and Removable',
  shortName: process.env.EVENT_SHORT   || 'MAAD Lecture 2027',
  date:      process.env.EVENT_DATE    || 'Saturday, 9 January 2027',
  time:      process.env.EVENT_TIME    || '9.00 am – 4.15 pm',
  venue:     process.env.EVENT_VENUE   || 'Wisma Malaysian Dental Association (MDA), Petaling Jaya',
  capacity:  parseInt(process.env.EVENT_CAPACITY || '100', 10),
  email:     process.env.EVENT_EMAIL   || 'maadmalaysia@gmail.com',
  baseUrl:   process.env.FRONTEND_URL  || 'https://events.maad.com.my',

  // ── Packages ────────────────────────────────────────────────
  packages: { LECTURE: 'Lecture', LECTURE_WORKSHOP: 'Lecture + Workshop' },
  // Package types closed to new registrations, comma-separated, e.g. CLOSED_PACKAGES=LECTURE_WORKSHOP
  closedPackages: (process.env.CLOSED_PACKAGES ?? '').split(',').map(s => s.trim()).filter(Boolean),
  // Hands-on workshop seats (counted by the database layer)
  workshopCap: parseInt(process.env.WORKSHOP_CAP || '10', 10),

  // ── Fee table (MYR), single delegate ───────────────────────────
  // category -> { label, <package>: { <membership>: amount } }. The server recomputes the
  // amount on every registration; the browser only displays it. MDSA has no non-member fee.
  pricing: {
    UG_GAP: {
      label: 'Undergraduate Dental Student / Graduate Awaiting Posting (GAP)',
      LECTURE:          { MAAD_MEMBER: 80,  NON_MEMBER: 100 },
      LECTURE_WORKSHOP: { MAAD_MEMBER: 200, NON_MEMBER: 250 },
    },
    PG_GDP: {
      label: 'Postgraduate Dental Student / General Dental Practitioner (GDP)',
      LECTURE:          { MAAD_MEMBER: 100, NON_MEMBER: 150 },
      LECTURE_WORKSHOP: { MAAD_MEMBER: 200, NON_MEMBER: 250 },
    },
    MDSA: {
      label: 'MDSA Member (must register as MAAD member)',
      LECTURE:          { MAAD_MEMBER: 50 },
      LECTURE_WORKSHOP: { MAAD_MEMBER: 200 },
    },
  },

  // ── Bank details for manual transfer (MAAD's account; BANK_* env vars override these defaults) ──
  bank: {
    accountName:   process.env.BANK_ACCOUNT_NAME   || 'Persatuan Pergigian Estetik Malaysia',
    accountNumber: process.env.BANK_ACCOUNT_NUMBER || '514169140255',
    bankName:      process.env.BANK_NAME           || 'Maybank Berhad',
    branch:        process.env.BANK_BRANCH         || '',
    swiftCode:     process.env.BANK_SWIFT          || 'MBBEMYKL',
  },

  // ── BillPlz ───────────────────────────────────────────────────
  // MAAD's own Billplz collection: set BILLPLZ_COLLECTION_ID (no fallback, so a missing value fails loudly
  // instead of billing into another organisation's collection).
  billplz: {
    collectionId: process.env.BILLPLZ_COLLECTION_ID,
    sandbox:      process.env.BILLPLZ_SANDBOX === 'true' || process.env.BILLPLZ_SANDBOX === '1',
    baseUrl:      process.env.BILLPLZ_SANDBOX === 'true' || process.env.BILLPLZ_SANDBOX === '1'
      ? 'https://www.billplz-sandbox.com/bills'
      : 'https://www.billplz.com/bills',
  },
};

/** Price a registration by category + package + membership. Throws if invalid or closed. */
function getTier(category, packageType, membership) {
  const fee = config.pricing[category];
  if (!fee) throw new Error(`Invalid category: ${category}`);
  if (!config.packages[packageType]) throw new Error(`Invalid package type: ${packageType}`);
  if (config.closedPackages.includes(packageType)) throw new Error(`Registration for ${packageType} is closed`);
  const amount = fee[packageType][membership];
  if (amount === undefined) throw new Error(`Invalid pricing: ${category} requires MAAD membership`);
  return { tierKey: category, label: fee.label, amount, pax: 1 };
}

module.exports = { ...config, getTier };
