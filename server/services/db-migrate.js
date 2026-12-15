// server/services/db-migrate.js
// Seed/status helper for MariaDB (schema: sql/schema.mariadb.sql).
//
// Usage:
//   npm run db:seed      — insert demo rows (no-op if already present)
//   npm run db:status    — show live counts and check the table layout
'use strict';

require('dotenv').config();
const db = require('./db');
const crypto = require('crypto');

function qrHash(regId, idx) {
  return crypto.createHash('sha256').update(`${regId}-${idx}-${Date.now()}-${Math.random()}`).digest('hex').slice(0, 24);
}

const SEEDS = [
  {
    reg: {
      id: 'MAAD27-1001', reg_mode: 'SINGLE', package_type: 'COMBO', membership: 'MAP_MEMBER',
      tier_key: 'MAP_SINGLE', category_label: 'Combo Lecture & Hands-On - MAAD Member',
      pax_count: 1, total_amount: 1000.00, payment_method: 'BILLPLZ',
      paid: true, bill_id: 'BILL-883210', bill_url: 'https://www.billplz.com/bills/883210',
      consent_tnc: true, consent_pdpa: true,
    },
    attendees: [
      { is_primary: true, title: 'Dr', full_name: 'LIM WEI JIE', nric_passport: '890412-10-5431', email: 'limwj@dentistry.com', phone_mobile: '+60123456789', phone_office: '+60379561122', institution: 'Gleneagles KL', address_practice: 'Suite 4-1, Gleneagles Medical Centre, Jalan Ampang, KL', mdc_no: 'MDC-88421', food_preference: 'Non-vegetarian' },
    ],
  },
  {
    reg: {
      id: 'MAAD27-1002', reg_mode: 'GROUP', package_type: 'LECTURE_ONLY', membership: 'NON_MEMBER',
      tier_key: 'NON_MAP_GROUP_5', category_label: 'Lecture Only - Group of 5 (Non Member)',
      pax_count: 5, total_amount: 2000.00, payment_method: 'MANUAL_RECEIPT',
      paid: false, receipt_status: 'PENDING',
      consent_tnc: true, consent_pdpa: true,
    },
    attendees: [
      { is_primary: true, title: 'Dato', full_name: 'DATO DR SITI AMINAH BINTI ZAIN', nric_passport: '780101-14-6020', email: 'siti.aminah@kualalumpurdental.com', phone_mobile: '+60198882345', phone_office: '+60321458899', institution: 'Bangsar Dental Specialist', address_practice: 'Bangsar Dental Specialist, Jalan Telawi 3, Bangsar', mdc_no: 'MDC-44210', food_preference: 'Vegetarian' },
      { is_primary: false, title: 'Dr', full_name: 'DR TAN KIAN HENG', nric_passport: '920304-07-5511', email: 'tan.kh@kualalumpurdental.com', phone_mobile: '+60173322110', phone_office: null, institution: 'Bangsar Dental Specialist', address_practice: null, mdc_no: 'MDC-90112', food_preference: 'Non-vegetarian' },
    ],
  },
];

async function status() {
  const problems = await db.checkSchema();
  if (problems.length) { problems.forEach(p => console.log('  ✗', p)); }
  else console.log('Schema        : OK');
  const s = await db.getStats();
  console.log('Registrations :', s.totalRegistrations);
  console.log('Paid          :', s.paid);
  console.log('Attendees     :', s.totalAttendees);
  console.log('Checked-in    :', s.checkedIn);
  Object.entries(s.byPackage).forEach(([k, n]) => console.log(`  ${k.padEnd(15)}`, n));
}

async function seed() {
  for (const s of SEEDS) {
    const r = s.reg;
    if (await db.findRegistrationById(r.id)) { console.log(`  = ${r.id} already present`); continue; }
    await db.createRegistration({
      id: r.id, regMode: r.reg_mode, packageType: r.package_type, membership: r.membership,
      tierKey: r.tier_key, categoryLabel: r.category_label, paxCount: r.pax_count,
      totalAmount: r.total_amount, paymentMethod: r.payment_method, paid: r.paid || false,
      paidAt: r.paid ? new Date() : null, billId: r.bill_id, billUrl: r.bill_url,
      receiptStatus: r.receipt_status, consentTnc: r.consent_tnc, consentPdpa: r.consent_pdpa,
    }, s.attendees.map(a => ({
      title: a.title, fullName: a.full_name, nricPassport: a.nric_passport, email: a.email,
      phoneMobile: a.phone_mobile, phoneOffice: a.phone_office, institution: a.institution,
      addressPractice: a.address_practice, mdcNo: a.mdc_no, foodPreference: a.food_preference,
    })));
    console.log(`  ✓ ${r.id} — ${s.attendees.length} attendee(s)`);
  }
}

async function main() {
  const wantSeed = process.argv.includes('--seed') || process.argv.includes('--reset');
  const wantStatus = process.argv.includes('--status');
  try {
    if (wantStatus) await status();
    else if (wantSeed) { await seed(); console.log('\n[MIGRATE] ✅ Done. Run: npm run dev\n'); }
    else console.log('Use --seed or --status');
  } catch (e) {
    console.error('\n[MIGRATE] ✗', e.message);
    process.exitCode = 1;
  } finally {
    await db.getPool().end().catch(() => {});
  }
}

main();
