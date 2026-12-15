// Single serverless entry point for every /api/* route (Vercel, Node runtime).
const crypto = require('crypto');
const QRCode = require('qrcode');
const { FEES, WORKSHOP_CAP, publicEvent, eventCode } = require('./_config');
const { db, q, x, normReg, normAtt } = require('./_db');

const env = process.env;

// ───────────────────────── data access ─────────────────────────
async function regWithAttendees(id) {
  const [r] = await q('SELECT * FROM lec_registrations WHERE id = ?', [id]);
  if (!r) return null;
  const reg = normReg(r);
  reg.attendees = (await q('SELECT * FROM lec_attendees WHERE registration_id = ? ORDER BY id', [id])).map(normAtt);
  return reg;
}
async function seatsTaken() {
  const [r] = await q(`SELECT COUNT(*) AS n FROM lec_registrations
    WHERE package_type = 'LECTURE_WORKSHOP' AND COALESCE(receipt_status,'') <> 'REJECTED'
      AND (paid = 1 OR payment_method = 'MANUAL_RECEIPT' OR registered_at > NOW() - INTERVAL 60 MINUTE)`);
  return Number(r.n);
}
// Inserts registration + attendee atomically; enforces the workshop cap under a named lock.
async function createRegistration(reg, att) {
  const conn = await db().getConnection();
  let locked = false;
  try {
    if (reg.package_type === 'LECTURE_WORKSHOP') {
      const [[l]] = await conn.query("SELECT GET_LOCK('maad_workshop_seats', 8) AS ok");
      if (l.ok !== 1) throw new Error('LOCK_TIMEOUT');
      locked = true;
      const [[c]] = await conn.query(`SELECT COUNT(*) AS n FROM lec_registrations
        WHERE package_type = 'LECTURE_WORKSHOP' AND COALESCE(receipt_status,'') <> 'REJECTED'
          AND (paid = 1 OR payment_method = 'MANUAL_RECEIPT' OR registered_at > NOW() - INTERVAL 60 MINUTE)`);
      if (Number(c.n) >= WORKSHOP_CAP) throw new Error('WORKSHOP_FULL');
    }
    await conn.beginTransaction();
    await conn.query(`INSERT INTO lec_registrations
      (id, category, package_type, membership, category_label, pax_count, total_amount, payment_method, paid,
       receipt_data, receipt_mime, receipt_filename, receipt_status, consent_tnc, consent_pdpa)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [reg.id, reg.category, reg.package_type, reg.membership, reg.category_label, reg.pax_count, reg.total_amount,
       reg.payment_method, reg.paid ? 1 : 0, reg.receipt_data, reg.receipt_mime, reg.receipt_filename,
       reg.receipt_status, reg.consent_tnc ? 1 : 0, reg.consent_pdpa ? 1 : 0]);
    await conn.query(`INSERT INTO lec_attendees
      (registration_id, is_primary, title, full_name, email, phone_mobile, phone_office, institution,
       address_practice, mdc_no, food_preference, qr_hash)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
      [reg.id, att.is_primary ? 1 : 0, att.title, att.full_name, att.email, att.phone_mobile, att.phone_office,
       att.institution, att.address_practice, att.mdc_no, att.food_preference, att.qr_hash]);
    await conn.commit();
  } catch (e) {
    try { await conn.rollback(); } catch (_) {}
    throw e;
  } finally {
    if (locked) { try { await conn.query("SELECT RELEASE_LOCK('maad_workshop_seats')"); } catch (_) {} }
    conn.release();
  }
}

// ───────────────────────── helpers ─────────────────────────
const send = (res, code, body) => res.status(code).json(body);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const clean = (v, max = 255) => String(v ?? '').trim().slice(0, max);
const siteUrl = () => (env.SITE_URL || '').replace(/\/$/, '');
const money = n => 'RM ' + Number(n).toFixed(2);
const PKG_LABEL = { LECTURE: 'Lecture', LECTURE_WORKSHOP: 'Lecture + Workshop' };

function safeEqual(a, b) {
  const x = Buffer.from(String(a || '')), y = Buffer.from(String(b || ''));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}
function isAdmin(req) {
  if (!env.ADMIN_KEY) return false;
  const q = new URL(req.url, 'http://x').searchParams.get('key');
  return safeEqual(req.headers['x-admin-key'] || q, env.ADMIN_KEY);
}
function statusOf(r) {
  if (r.paid) return 'PAID';
  if (r.payment_method === 'MANUAL_RECEIPT') return r.receipt_status === 'REJECTED' ? 'REJECTED' : 'PENDING';
  return 'AWAITING_PAYMENT';
}
const newId = () => 'MAAD27-' + crypto.randomBytes(5).toString('base64url').replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 6).padEnd(6, '7');

// ───────────────────────── email (Resend) ─────────────────────────
async function sendMail({ to, subject, html, attachments }) {
  if (!env.RESEND_API_KEY) return { skipped: true };
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + env.RESEND_API_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: env.EVENT_FROM_EMAIL, to: [to], subject, html, attachments }),
  });
  if (!r.ok) console.error('Resend error', r.status, await r.text());
  return { ok: r.ok };
}
const shell = body => `<div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;color:#2a2127">
  <div style="background:#5a2239;color:#fff;padding:18px 22px;border-radius:14px 14px 0 0"><b style="font-size:22px;letter-spacing:.02em">MAAD</b>
  <span style="margin-left:10px;font-size:12px;letter-spacing:.05em;text-transform:uppercase">Lecture Series / 2027</span></div>
  <div style="border:1px solid #e3cfd0;border-top:0;padding:22px;border-radius:0 0 14px 14px">${body}
  <p style="font-size:12px;color:#6f5f66;margin-top:22px">Under the Prostheses: Fixed and Removable · Saturday, 9 January 2027 · Wisma MDA, Petaling Jaya</p></div></div>`;

async function sendTickets(regId) {
  const reg = await regWithAttendees(regId);
  if (!reg) return;
  for (const a of reg.attendees) await sendTicketEmail(reg, a);
}
async function sendTicketEmail(reg, a) {
  const png = await QRCode.toBuffer(a.qr_hash, { width: 320, margin: 1 });
  const html = shell(`<h2 style="color:#5a2239;margin-top:0">You're registered</h2>
    <p>Dear ${esc(a.title)} ${esc(a.full_name)},</p>
    <p>Your registration is confirmed. Please show this QR code at the registration desk on <b>9 January 2027</b> (9.00 am).</p>
    <p><img src="cid:ticket-qr" width="200" height="200" alt="Ticket QR"></p>
    <table style="font-size:14px"><tr><td style="color:#6f5f66;padding-right:12px">Reference</td><td><b>${esc(reg.id)}</b></td></tr>
    <tr><td style="color:#6f5f66">Package</td><td>${esc(PKG_LABEL[reg.package_type])}</td></tr>
    <tr><td style="color:#6f5f66">Amount</td><td>${money(reg.total_amount)}</td></tr></table>
    <p style="font-size:13px;color:#6f5f66">Registrations are non-transferable and non-refundable.</p>`);
  return sendMail({
    to: a.email, subject: `MAAD Lecture Series 2027 — your ticket (${reg.id})`, html,
    attachments: [{ filename: 'ticket-qr.png', content: png.toString('base64'), content_id: 'ticket-qr' }],
  });
}

// ───────────────────────── Billplz ─────────────────────────
const billplzBase = () => (env.BILLPLZ_BASE || 'https://www.billplz.com/api/v3').replace(/\/$/, '');
const billplzAuth = () => 'Basic ' + Buffer.from((env.BILLPLZ_API_KEY || '') + ':').toString('base64');

async function createBill(reg, att) {
  if (!env.BILLPLZ_API_KEY || !env.BILLPLZ_COLLECTION_ID) throw new Error('BILLPLZ_NOT_CONFIGURED');
  const body = new URLSearchParams({
    collection_id: env.BILLPLZ_COLLECTION_ID,
    email: att.email, name: att.full_name.slice(0, 255),
    amount: String(Math.round(reg.total_amount * 100)),
    description: `MAAD Lecture Series 2027 — ${PKG_LABEL[reg.package_type]}`.slice(0, 200),
    callback_url: siteUrl() + '/api/billplz/callback',
    redirect_url: siteUrl() + '/' + eventCode() + '?ref=' + reg.id,
    reference_1_label: 'Ref', reference_1: reg.id,
  });
  if (att.phone_mobile) body.set('mobile', att.phone_mobile.replace(/[^\d+]/g, ''));
  const r = await fetch(billplzBase() + '/bills', { method: 'POST', headers: { Authorization: billplzAuth() }, body });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.id) throw new Error('BILLPLZ_ERROR ' + JSON.stringify(j).slice(0, 200));
  return { id: j.id, url: j.url };
}

function verifyBillplzSignature(p) {
  const key = env.BILLPLZ_XSIGNATURE_KEY;
  if (!key || !p.x_signature) return false;
  const str = Object.keys(p).filter(k => k !== 'x_signature').sort().map(k => k + p[k]).join('|');
  const sig = crypto.createHmac('sha256', key).update(str).digest('hex');
  return safeEqual(sig, p.x_signature);
}

// Marks paid exactly once; returns true if this call changed it.
async function markPaid(regId) {
  const r = await x('UPDATE lec_registrations SET paid = 1, paid_at = NOW() WHERE id = ? AND paid = 0', [regId]);
  return r.affectedRows === 1;
}

// ───────────────────────── route handlers ─────────────────────────
async function getEvent(req, res) {
  let seatsLeft = null;
  try {
    seatsLeft = Math.max(0, WORKSHOP_CAP - (await seatsTaken()));
  } catch (e) { /* leave null */ }
  send(res, 200, { ...publicEvent(), seatsLeft });
}

async function register(req, res) {
  const b = req.body || {};
  const p = b.primary || {};
  const errors = [];

  const fee = FEES[b.category];
  if (!fee) errors.push('Invalid registration category.');
  if (!['LECTURE', 'LECTURE_WORKSHOP'].includes(b.packageType)) errors.push('Invalid package.');
  if (!['MAAD_MEMBER', 'NON_MEMBER'].includes(b.membership)) errors.push('Invalid membership.');
  const amount = fee && fee[b.packageType] && fee[b.packageType][b.membership];
  if (fee && amount === undefined) errors.push('This category requires MAAD membership.');
  if (!['BILLPLZ', 'MANUAL_RECEIPT'].includes(b.paymentMethod)) errors.push('Invalid payment method.');

  const att = {
    is_primary: true,
    title: clean(p.title, 20),
    full_name: clean(p.fullName).toUpperCase(),
    email: clean(p.email).toLowerCase(),
    phone_mobile: clean(p.phoneMobile, 30),
    phone_office: clean(p.phoneOffice, 30) || null,
    institution: clean(p.institution) || null,
    address_practice: clean(p.addressPractice, 500),
    mdc_no: clean(p.mdcNo, 40) || null,
    food_preference: p.foodPreference === 'Vegetarian' ? 'Vegetarian' : 'Non-vegetarian',
    qr_hash: crypto.randomBytes(16).toString('hex'),
  };
  if (!att.full_name) errors.push('Full name is required.');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(att.email)) errors.push('A valid email address is required.');
  if (!att.phone_mobile) errors.push('Mobile phone is required.');
  if (!att.address_practice) errors.push('Address of practice is required.');
  if (b.consent !== true) errors.push('You must accept the Terms and Conditions.');

  let receipt = null;
  if (b.paymentMethod === 'MANUAL_RECEIPT') {
    const r = b.receipt || {};
    const okMime = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'].includes(r.mime);
    const raw = typeof r.data === 'string' ? r.data : '';
    if (!okMime || !raw) errors.push('Proof of payment is required (JPG, PNG, WEBP or PDF).');
    else if (Buffer.byteLength(raw, 'base64') > 3 * 1024 * 1024) errors.push('Proof of payment exceeds the 3MB limit.');
    else receipt = { mime: r.mime, name: clean(r.filename, 120) || 'receipt', data: raw };
  }
  if (errors.length) return send(res, 400, { error: 'Please correct the form.', details: errors });

  const reg = {
    id: newId(), category: b.category, package_type: b.packageType, membership: b.membership,
    category_label: fee.label, pax_count: 1, total_amount: amount,
    payment_method: b.paymentMethod, paid: false,
    receipt_data: receipt?.data || null, receipt_mime: receipt?.mime || null,
    receipt_filename: receipt?.name || null, receipt_status: receipt ? 'PENDING' : null,
    consent_tnc: true, consent_pdpa: true,
  };

  try {
    await createRegistration(reg, att);
  } catch (error) {
    if (/WORKSHOP_FULL/.test(error.message)) {
      return send(res, 409, { error: 'The hands-on workshop is full. Please choose the Lecture package.' });
    }
    console.error('create_registration', error);
    return send(res, 500, { error: 'Could not save your registration. Please try again.' });
  }

  if (reg.payment_method === 'BILLPLZ') {
    try {
      const bill = await createBill(reg, att);
      await x('UPDATE lec_registrations SET bill_id = ?, bill_url = ? WHERE id = ?', [bill.id, bill.url, reg.id]);
      return send(res, 201, { id: reg.id, billUrl: bill.url, message: 'Redirecting to the payment page…' });
    } catch (e) {
      console.error(e);
      await x('DELETE FROM lec_registrations WHERE id = ?', [reg.id]); // release the seat
      const msg = /NOT_CONFIGURED/.test(e.message)
        ? 'Online payment is not available right now. Please use bank transfer.'
        : 'Could not create the payment bill. Please try again or use bank transfer.';
      return send(res, 502, { error: msg });
    }
  }

  await sendMail({
    to: att.email, subject: `MAAD Lecture Series 2027 — registration received (${reg.id})`,
    html: shell(`<h2 style="color:#5a2239;margin-top:0">Registration received</h2>
      <p>Dear ${esc(att.title)} ${esc(att.full_name)}, thank you for registering. Your payment slip is being verified; your ticket will be emailed once it is approved.</p>
      <p>Reference: <b>${esc(reg.id)}</b><br>Amount: <b>${money(reg.total_amount)}</b></p>`),
  });
  return send(res, 201, { id: reg.id, message: 'Your payment slip has been received. MAAD will verify it and email your ticket once approved.' });
}

async function billplzCallback(req, res) {
  const p = req.body || {};
  if (!verifyBillplzSignature(p)) return send(res, 401, { error: 'Bad signature' });
  const [reg] = await q('SELECT id FROM lec_registrations WHERE bill_id = ?', [String(p.id || '')]);
  if (reg && String(p.paid) === 'true' && (await markPaid(reg.id))) await sendTickets(reg.id);
  send(res, 200, { ok: true });
}

async function listParticipants(req, res) {
  const regs = await q(`SELECT id, category, package_type, membership, category_label, pax_count, total_amount,
    payment_method, paid, paid_at, bill_id, bill_url, receipt_filename, receipt_mime, receipt_status, registered_at
    FROM lec_registrations ORDER BY registered_at DESC`);
  const atts = (await q('SELECT * FROM lec_attendees ORDER BY id')).map(normAtt);
  const by = {};
  for (const a of atts) (by[a.registration_id] ||= []).push(a);
  send(res, 200, regs.map(normReg).map(r => ({ ...r, attendees: by[r.id] || [], status: statusOf(r), has_receipt: !!r.receipt_filename })));
}

async function getReceipt(req, res, id) {
  const [data] = await q('SELECT receipt_data, receipt_mime, receipt_filename FROM lec_registrations WHERE id = ?', [id]);
  if (!data || !data.receipt_data) return send(res, 404, { error: 'No receipt on file.' });
  res.setHeader('Content-Type', data.receipt_mime);
  res.setHeader('Content-Disposition', `inline; filename="${String(data.receipt_filename).replace(/[^\w.\-]/g, '_')}"`);
  res.status(200).send(Buffer.from(data.receipt_data, 'base64'));
}

async function reviewReceipt(req, res, id) {
  const approve = !!(req.body && req.body.approved);
  const [reg] = await q('SELECT id, payment_method, paid FROM lec_registrations WHERE id = ?', [id]);
  if (!reg || reg.payment_method !== 'MANUAL_RECEIPT') return send(res, 404, { error: 'Manual receipt registration not found.' });
  if (approve) {
    await x("UPDATE lec_registrations SET receipt_status = 'APPROVED' WHERE id = ?", [id]);
    if (await markPaid(id)) await sendTickets(id);
    return send(res, 200, { ok: true, status: 'PAID' });
  }
  await x("UPDATE lec_registrations SET receipt_status = 'REJECTED', paid = 0, paid_at = NULL WHERE id = ?", [id]);
  const [a] = await q('SELECT email, full_name, title FROM lec_attendees WHERE registration_id = ? AND is_primary = 1 LIMIT 1', [id]);
  if (a) await sendMail({ to: a.email, subject: `MAAD Lecture Series 2027 — payment slip not accepted (${id})`,
    html: shell(`<p>Dear ${esc(a.title)} ${esc(a.full_name)}, we could not verify the payment slip for registration <b>${esc(id)}</b>. Please contact the organisers${env.CONTACT_EMAIL ? ' at ' + esc(env.CONTACT_EMAIL) : ''}.</p>`) });
  send(res, 200, { ok: true, status: 'REJECTED' });
}

async function verifyPayment(req, res, id) {
  const [reg] = await q('SELECT id, bill_id, paid, payment_method FROM lec_registrations WHERE id = ?', [id]);
  if (!reg || reg.payment_method !== 'BILLPLZ' || !reg.bill_id) return send(res, 404, { error: 'No Billplz bill for this registration.' });
  if (reg.paid) return send(res, 200, { paid: true, changed: false });
  const r = await fetch(`${billplzBase()}/bills/${reg.bill_id}`, { headers: { Authorization: billplzAuth() } });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) return send(res, 502, { error: 'Could not reach Billplz.' });
  let changed = false;
  if (j.paid === true && (await markPaid(id))) { changed = true; await sendTickets(id); }
  send(res, 200, { paid: j.paid === true, changed, state: j.state });
}

async function resendTicket(req, res, attendeeId) {
  const [row] = await q('SELECT * FROM lec_attendees WHERE id = ?', [Number(attendeeId) || 0]);
  if (!row) return send(res, 404, { error: 'Attendee not found.' });
  const a = normAtt(row);
  const [rg] = await q('SELECT * FROM lec_registrations WHERE id = ?', [a.registration_id]);
  const reg = normReg(rg);
  if (!reg.paid) return send(res, 409, { error: 'Registration is not paid yet.' });
  const r = await sendTicketEmail(reg, a);
  send(res, r.skipped ? 503 : 200, r.skipped ? { error: 'Email is not configured (RESEND_API_KEY).' } : { ok: true });
}

async function remind(req, res) {
  if (!env.RESEND_API_KEY) return send(res, 503, { error: 'Email is not configured (RESEND_API_KEY).' });
  const data = await q(`SELECT a.email, a.full_name, a.title, r.package_type FROM lec_attendees a
    JOIN lec_registrations r ON r.id = a.registration_id WHERE r.paid = 1`);
  let sent = 0;
  for (const a of data || []) {
    const ws = a.package_type === 'LECTURE_WORKSHOP' ? '<p>Please arrive by 9.00 am; the hands-on workshop starts at 1.15 pm.</p>' : '<p>Registration opens at 9.00 am.</p>';
    const r = await sendMail({ to: a.email, subject: 'Reminder — MAAD Lecture Series 2027, Saturday 9 January',
      html: shell(`<p>Dear ${esc(a.title)} ${esc(a.full_name)},</p><p>This is a reminder that <b>Under the Prostheses: Fixed and Removable</b> takes place on <b>Saturday, 9 January 2027</b> at Wisma MDA, Petaling Jaya. Please bring the QR ticket from your confirmation email.</p>${ws}`) });
    if (r.ok) sent++;
  }
  send(res, 200, { sent });
}

async function checkIn(req, res, attendeeId) {
  const on = !!(req.body && req.body.checkedIn);
  const [a] = await q(`SELECT a.id, r.paid FROM lec_attendees a JOIN lec_registrations r ON r.id = a.registration_id
    WHERE a.id = ?`, [Number(attendeeId) || 0]);
  if (!a) return send(res, 404, { error: 'Attendee not found.' });
  if (on && !a.paid) return send(res, 409, { error: 'Registration is not paid yet.' });
  await x('UPDATE lec_attendees SET checked_in = ?, ci_at = ? WHERE id = ?', [on ? 1 : 0, on ? new Date() : null, a.id]);
  send(res, 200, { ok: true });
}

async function deleteRegistration(req, res, id) {
  await x('DELETE FROM lec_registrations WHERE id = ?', [id]);
  send(res, 200, { ok: true });
}

// ───────────────────────── router ─────────────────────────
module.exports = async function handler(req, res) {
  try {
    if (!env.DB_USER || !env.DB_NAME) return send(res, 500, { error: 'Server is not configured (DB_* env vars).' });
    const seg = new URL(req.url, 'http://x').pathname.replace(/^\/api\/?/, '').split('/').filter(Boolean);
    const m = req.method;
    const [a, b, c] = seg;

    // public
    if (m === 'GET' && a === 'event' && !b) return getEvent(req, res);
    if (m === 'POST' && a === 'register' && !b) return register(req, res);
    if (m === 'POST' && a === 'billplz' && b === 'callback') return billplzCallback(req, res);

    // admin
    if (a === 'participants') {
      if (!isAdmin(req)) return send(res, 401, { error: 'Unauthorized' });
      if (m === 'GET' && !b) return listParticipants(req, res);
      if (m === 'POST' && b === 'remind') return remind(req, res);
      if (m === 'POST' && b === 'checkin' && c) return checkIn(req, res, c);
      if (m === 'POST' && b === 'resend-ticket' && c) return resendTicket(req, res, c);
      if (b && c === 'receipt' && m === 'GET') return getReceipt(req, res, b);
      if (b && c === 'receipt' && (m === 'PATCH' || m === 'POST')) return reviewReceipt(req, res, b);
      if (b && c === 'verify-payment') return verifyPayment(req, res, b);
      if (b && !c && m === 'DELETE') return deleteRegistration(req, res, b);
    }
    send(res, 404, { error: 'Not found' });
  } catch (e) {
    console.error(e);
    send(res, 500, { error: 'Unexpected server error.' });
  }
};

module.exports.config = { api: { bodyParser: { sizeLimit: '4mb' } } };
