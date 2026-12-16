// server/services/db.js
// MariaDB / MySQL (mysql2) data layer for registrations + attendees.
// Same exported API as the old Supabase version, so routes are unchanged.
'use strict';

require('dotenv').config();
const mysql  = require('mysql2/promise');
const crypto = require('crypto');

// Table names are configurable (default: registrations / attendees) but must be plain identifiers.
const ident = (v, d) => {
  const s = String(v || d);
  if (!/^[A-Za-z0-9_]+$/.test(s)) throw new Error(`[DB] invalid table name: ${s}`);
  return '`' + s + '`';
};
const REG = ident(process.env.REG_TABLE, 'registrations');
const ATT = ident(process.env.ATT_TABLE, 'attendees');

// One `registrations` table holds every event. Rows of this event carry EVENT_CODE_DB in
// registrations.event_code and ids start with ID_PREFIX; other events' rows are never read or changed.
// For the next event set EVENT_SLUG and ID_PREFIX (e.g. MAAD2028 / MAAD28) and deploy.
const EVT = String(process.env.EVENT_SLUG || 'MAAD2027').trim();
const PFX = String(process.env.ID_PREFIX || 'MAAD27').trim();
if (!/^[A-Za-z0-9_-]+$/.test(EVT) || !/^[A-Za-z0-9]+$/.test(PFX)) throw new Error('[DB] invalid EVENT_SLUG / ID_PREFIX');

// Columns the app reads/writes. testConnection() compares these with the live tables.
const REQUIRED_COLUMNS = {
  [REG]: ['id', 'event_code', 'category', 'package_type', 'membership', 'category_label', 'pax_count',
    'total_amount', 'payment_method', 'paid', 'paid_at', 'bill_id', 'bill_url', 'receipt_data',
    'receipt_mime', 'receipt_filename', 'receipt_status', 'consent_tnc', 'consent_pdpa',
    'registered_at', 'updated_at'],
  [ATT]: ['id', 'registration_id', 'is_primary', 'title', 'full_name', 'nric_passport', 'email',
    'phone_mobile', 'phone_office', 'institution', 'address_practice', 'mdc_no', 'food_preference',
    'qr_hash', 'checked_in', 'ci_mode', 'ci_at', 'created_at'],
};

// ── Pool (singleton) ─────────────────────────────────────────────
let _pool = null;

function getPool() {
  if (_pool) return _pool;
  const e = process.env;
  if (!e.DB_USER || !e.DB_NAME) {
    throw new Error('[DB] Missing environment variable: DB_USER / DB_NAME (and DB_PASSWORD, DB_HOST)');
  }
  _pool = mysql.createPool({
    host: e.DB_HOST || 'localhost',
    port: Number(e.DB_PORT || 3306),
    user: e.DB_USER,
    password: e.DB_PASSWORD || '',
    database: e.DB_NAME,
    charset: 'utf8mb4',
    timezone: 'Z',
    decimalNumbers: true,
    waitForConnections: true,
    connectionLimit: Number(e.DB_POOL || 5),
    ssl: e.DB_SSL === 'true' ? { rejectUnauthorized: false } : undefined,
  });
  _pool.pool.on('connection', c => c.query("SET time_zone = '+00:00'"));
  return _pool;
}

const rows = async (sql, params, conn) => (await (conn || getPool()).query(sql, params))[0];

function genQrHash(regId, seed) {
  return crypto.createHash('sha256').update(`${regId}-${seed}-${Date.now()}-${Math.random()}`).digest('hex').slice(0, 24);
}

// Accepts Date, ISO string or 'YYYY-MM-DD HH:MM:SS' (treated as UTC).
const toDate = v => {
  if (!v) return null;
  if (v instanceof Date) return v;
  const s = String(v);
  return new Date(/[TZ]|[+-]\d\d:?\d\d$/.test(s) ? s : s.replace(' ', 'T') + 'Z');
};

const iso = d => (d ? new Date(d).toISOString() : null);

// ── Row mappers: snake_case DB → camelCase JS ──────────────────
function attendeeRow(r) {
  if (!r) return null;
  return {
    id:              r.id,
    registrationId:  r.registration_id,
    isPrimary:       Boolean(r.is_primary),
    title:           r.title || '',
    fullName:        r.full_name,
    nricPassport:    r.nric_passport,
    email:           r.email,
    phoneMobile:     r.phone_mobile || null,
    phoneOffice:     r.phone_office || null,
    institution:     r.institution || null,
    addressPractice: r.address_practice || null,
    mdcNo:           r.mdc_no || null,
    foodPreference:  r.food_preference || 'Non-vegetarian',
    qrHash:          r.qr_hash,
    checkedIn:       Boolean(r.checked_in),
    ciMode:          r.ci_mode || null,
    ciAt:            iso(r.ci_at),
    createdAt:       iso(r.created_at),
  };
}

function registrationRow(r) {
  if (!r) return null;
  return {
    id:             r.id,
    packageType:    r.package_type,
    membership:     r.membership,
    category:       r.category,
    categoryLabel:  r.category_label,
    paxCount:       r.pax_count,
    totalAmount:    Number(r.total_amount),
    paymentMethod:  r.payment_method,
    paid:           Boolean(r.paid),
    paidAt:         iso(r.paid_at),
    billId:         r.bill_id || null,
    billUrl:        r.bill_url || null,
    receiptMime:      r.receipt_mime || null,
    receiptFilename:  r.receipt_filename || null,
    hasReceipt:       Boolean(r.has_receipt),
    receiptStatus:  r.receipt_status || null,
    consentTnc:     Boolean(r.consent_tnc),
    consentPdpa:    Boolean(r.consent_pdpa),
    registeredAt:   iso(r.registered_at),
    updatedAt:      iso(r.updated_at),
  };
}

// Never SELECT receipt_data in list queries (large base64); expose only whether one exists.
const REG_COLS = `id, category, package_type, membership, category_label, pax_count,
  total_amount, payment_method, paid, paid_at, bill_id, bill_url, receipt_mime, receipt_filename,
  (receipt_data IS NOT NULL) AS has_receipt, receipt_status, consent_tnc, consent_pdpa,
  registered_at, updated_at`;

// ── CREATE: registration + attendees (one transaction) ───────────
const WORKSHOP_TAKEN_SQL = `SELECT COUNT(*) AS n FROM ${REG}
  WHERE event_code = ? AND package_type = 'LECTURE_WORKSHOP' AND COALESCE(receipt_status, '') <> 'REJECTED'
    AND (paid = 1 OR payment_method = 'MANUAL_RECEIPT' OR registered_at > NOW() - INTERVAL 60 MINUTE)`;

/** Workshop seats held: paid, manual transfer awaiting review, or an unpaid online bill under 60 min old. */
async function workshopTaken(conn) {
  return Number((await rows(WORKSHOP_TAKEN_SQL, [EVT], conn))[0].n);
}

async function createRegistration(reg, attendees) {
  const cap = Number(require('../event-config').workshopCap);
  const conn = await getPool().getConnection();
  let locked = false;
  try {
    if (reg.packageType === 'LECTURE_WORKSHOP') {
      // Serialise workshop bookings so concurrent sign-ups cannot exceed the cap.
      const [[l]] = await conn.query("SELECT GET_LOCK('maad_workshop_seats', 8) AS ok");
      if (l.ok !== 1) throw new Error('[DB] could not take the workshop seat lock, please retry');
      locked = true;
      if (await workshopTaken(conn) >= cap) {
        const e = new Error('The hands-on workshop is full'); e.code = 'WORKSHOP_FULL'; throw e;
      }
    }
    await conn.beginTransaction();
    await conn.query(
      `INSERT INTO ${REG} (id, event_code, category, package_type, membership, category_label, pax_count,
         total_amount, payment_method, paid, paid_at, bill_id, bill_url, receipt_data, receipt_mime,
         receipt_filename, receipt_status, consent_tnc, consent_pdpa)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [reg.id, EVT, reg.category, reg.packageType, reg.membership, reg.categoryLabel, reg.paxCount,
       reg.totalAmount, reg.paymentMethod, reg.paid ? 1 : 0, toDate(reg.paidAt),
       reg.billId || null, reg.billUrl || null, reg.receiptData || null, reg.receiptMime || null,
       reg.receiptFilename || null, reg.receiptStatus || null, reg.consentTnc ? 1 : 0, reg.consentPdpa ? 1 : 0]
    );
    for (let i = 0; i < attendees.length; i++) {
      const a = attendees[i];
      await conn.query(
        `INSERT INTO ${ATT} (registration_id, is_primary, title, full_name, nric_passport, email, phone_mobile,
           phone_office, institution, address_practice, mdc_no, food_preference, qr_hash, checked_in)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
        [reg.id, i === 0 ? 1 : 0, a.title || '', a.fullName, a.nricPassport || null, a.email,
         a.phoneMobile || null, a.phoneOffice || null, a.institution || null, a.addressPractice || null,
         a.mdcNo || null, a.foodPreference || 'Non-vegetarian', genQrHash(reg.id, i)]
      );
    }
    await conn.commit();
  } catch (err) {
    await conn.rollback().catch(() => {});
    if (err.code === 'WORKSHOP_FULL') throw err;
    throw new Error(`[DB] ${err.message}`);
  } finally {
    if (locked) await conn.query("SELECT RELEASE_LOCK('maad_workshop_seats')").catch(() => {});
    conn.release();
  }
  return findRegistrationById(reg.id);
}

// ── FIND registration by id (with attendees) ────────────────────
async function attendeesFor(ids) {
  if (!ids.length) return {};
  const list = await rows(`SELECT * FROM ${ATT} WHERE registration_id IN (?) ORDER BY id ASC`, [ids]);
  const byReg = {};
  list.forEach(a => { (byReg[a.registration_id] = byReg[a.registration_id] || []).push(attendeeRow(a)); });
  return byReg;
}

async function findRegistrationById(id) {
  const regs = await rows(`SELECT ${REG_COLS} FROM ${REG} WHERE id = ? LIMIT 1`, [id]);
  if (!regs.length) return null;
  const by = await attendeesFor([id]);
  return { ...registrationRow(regs[0]), attendees: by[id] || [] };
}

async function findRegistrationByBillId(billId) {
  const regs = await rows(`SELECT id FROM ${REG} WHERE bill_id = ? LIMIT 1`, [billId]);
  return regs.length ? findRegistrationById(regs[0].id) : null;
}

// ── FIND ALL registrations (with nested attendees) ───────────────
async function findAllRegistrations(filter = {}) {
  const where = ['event_code = ?'], params = [EVT];
  if (filter.paid          !== undefined) { where.push('paid = ?');           params.push(filter.paid ? 1 : 0); }
  if (filter.packageType   !== undefined) { where.push('package_type = ?');   params.push(filter.packageType); }
  if (filter.receiptStatus !== undefined) { where.push('receipt_status = ?'); params.push(filter.receiptStatus); }
  const regs = await rows(
    `SELECT ${REG_COLS} FROM ${REG} WHERE ${where.join(' AND ')} ORDER BY registered_at DESC`,
    params
  );
  if (!regs.length) return [];
  const by = await attendeesFor(regs.map(r => r.id));
  return regs.map(r => ({ ...registrationRow(r), attendees: by[r.id] || [] }));
}

// ── UPDATE registration ──────────────────────────────────────────
const REG_COL = {
  paid: 'paid', paidAt: 'paid_at', billId: 'bill_id', billUrl: 'bill_url',
  receiptStatus: 'receipt_status',
};

async function updateRegistration(id, fields) {
  const sets = [], params = [];
  for (const [k, v] of Object.entries(fields)) {
    const col = REG_COL[k];
    if (!col) continue;
    sets.push(`${col} = ?`);
    params.push(k === 'paid' ? (v ? 1 : 0) : (k === 'paidAt' ? toDate(v) : v));
  }
  if (sets.length) await rows(`UPDATE ${REG} SET ${sets.join(', ')} WHERE id = ?`, [...params, id]);
  return findRegistrationById(id);
}

async function removeRegistration(id) {
  const res = await rows(`DELETE FROM ${REG} WHERE id = ?`, [id]);   // attendees cascade via FK
  return res.affectedRows > 0;
}

/** Raw receipt bytes for an admin download/preview — kept out of the normal row shape. */
async function findReceiptData(id) {
  const r = await rows(`SELECT receipt_data, receipt_mime, receipt_filename FROM ${REG} WHERE id = ? LIMIT 1`, [id]);
  if (!r.length || !r[0].receipt_data) return null;
  return { data: r[0].receipt_data, mime: r[0].receipt_mime, filename: r[0].receipt_filename };
}

// ── ATTENDEE lookups ──────────────────────────────────────────────
async function findAttendeeById(attendeeId) {
  const r = await rows(`SELECT * FROM ${ATT} WHERE id = ? LIMIT 1`, [attendeeId]);
  return attendeeRow(r[0]) || null;
}

async function findAttendeeByQr(qrHash) {
  const r = await rows(`SELECT a.* FROM ${ATT} a JOIN ${REG} r ON r.id = a.registration_id
     WHERE a.qr_hash = ? AND r.event_code = ? LIMIT 1`, [qrHash, EVT]);
  return attendeeRow(r[0]) || null;
}

async function searchAttendees(term) {
  const like = `%${String(term).replace(/[\\%_]/g, '\\$&')}%`;
  const r = await rows(
    `SELECT a.* FROM ${ATT} a JOIN ${REG} r ON r.id = a.registration_id
     WHERE r.event_code = ?
       AND (a.full_name LIKE ? OR a.nric_passport LIKE ? OR a.mdc_no LIKE ? OR a.registration_id LIKE ?)
     LIMIT 20`,
    [EVT, like, like, like, like]
  );
  return r.map(attendeeRow);
}

async function checkinAttendee(attendeeId, mode) {
  await rows(`UPDATE ${ATT} SET checked_in = 1, ci_mode = ?, ci_at = UTC_TIMESTAMP() WHERE id = ?`,
    [mode || 'Manual', attendeeId]);
  return findAttendeeById(attendeeId);
}

async function emailExists(email) {
  const r = await rows(`SELECT a.id FROM ${ATT} a JOIN ${REG} r ON r.id = a.registration_id
     WHERE a.email = ? AND r.event_code = ? AND COALESCE(r.receipt_status, '') <> 'REJECTED' LIMIT 1`,
    [email.toLowerCase(), EVT]);
  return r.length > 0;
}

async function nextId() {
  const r = await rows(
    `SELECT COALESCE(MAX(CAST(SUBSTRING(id, ?) AS UNSIGNED)), 1000) AS m FROM ${REG} WHERE id LIKE ?`,
    [PFX.length + 2, PFX + '-%']
  );
  return PFX + '-' + (Number(r[0].m) + 1);
}

// ── STATS (dashboard) ─────────────────────────────────────────
async function getStats() {
  const capacity = parseInt(process.env.EVENT_CAPACITY || '80', 10);
  const [[regs], [atts], pkg] = await Promise.all([
    rows(`SELECT COUNT(*) AS total, SUM(paid = 1) AS paid,
                 COALESCE(SUM(CASE WHEN paid = 1 THEN total_amount END), 0) AS revenue,
                 SUM(receipt_status = 'PENDING') AS pending FROM ${REG} WHERE event_code = ?`, [EVT]),
    rows(`SELECT COUNT(*) AS total, SUM(a.checked_in = 1) AS checked_in FROM ${ATT} a
          JOIN ${REG} r ON r.id = a.registration_id WHERE r.event_code = ?`, [EVT]),
    rows(`SELECT package_type, COUNT(*) AS n FROM ${REG} WHERE event_code = ? GROUP BY package_type`, [EVT]),
  ]);
  const byPackage = {};
  pkg.forEach(p => { byPackage[p.package_type] = Number(p.n); });
  const totalAttendees = Number(atts.total || 0);
  const wsCap = Number(require('../event-config').workshopCap);
  const wsTaken = await workshopTaken();
  return {
    totalRegistrations: Number(regs.total || 0),
    totalAttendees,
    capacity,
    seatsLeft:   Math.max(0, capacity - totalAttendees),
    paid:        Number(regs.paid || 0),
    revenue:     Number(regs.revenue || 0),
    pending:     Number(regs.pending || 0),
    checkedIn:   Number(atts.checked_in || 0),
    byPackage,
    workshopCap: wsCap,
    workshopTaken: wsTaken,
    workshopSeatsLeft: Math.max(0, wsCap - wsTaken),
  };
}

// ── STARTUP TEST: connect + verify the live tables match what the app writes ──
async function checkSchema() {
  const problems = [];
  for (const [table, cols] of Object.entries(REQUIRED_COLUMNS)) {
    const name = table.replace(/`/g, '');
    const live = await rows(
      'SELECT COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?', [name]);
    if (!live.length) { problems.push(`table ${name} does not exist (run sql/schema.mariadb.sql)`); continue; }
    const have = new Set(live.map(c => c.COLUMN_NAME));
    const missing = cols.filter(c => !have.has(c));
    if (missing.length) problems.push(`table ${name} is missing columns: ${missing.join(', ')} (run sql/migrate-append-events.sql)`);
  }
  return problems;
}

async function testConnection() {
  try {
    await rows('SELECT 1');
    const problems = await checkSchema();
    if (problems.length) {
      console.error('[DB] ✗ Connected, but schema does not match the app:\n  - ' + problems.join('\n  - '));
      return false;
    }
    console.log(`[DB] ✓ MariaDB connected (${process.env.DB_NAME}: ${REG}, ${ATT}; event ${EVT}, ids ${PFX}-)`);
    return true;
  } catch (err) {
    console.error('[DB] ✗ MariaDB connection failed:', err.message);
    return false;
  }
}

module.exports = {
  getPool, workshopTaken, testConnection, checkSchema,
  createRegistration, findRegistrationById, findRegistrationByBillId,
  findAllRegistrations, updateRegistration, removeRegistration, findReceiptData,
  findAttendeeById, findAttendeeByQr, searchAttendees, checkinAttendee,
  emailExists, nextId, getStats,
};
