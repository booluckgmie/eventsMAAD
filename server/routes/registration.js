// server/routes/registration.js — MAAD Lecture 2027
'use strict';

const express  = require('express');
const multer   = require('multer');
const router   = express.Router();
const ev       = require('../event-config');
const db       = require('../services/db');
const mailer   = require('../services/email');
const billplz  = require('../services/billplz');

// ── Receipt upload (manual bank transfer proof) ─────────────────
// Stored in the database as base64, not on disk — the app runs on
// serverless platforms with no persistent local filesystem.
const ALLOWED_MIME = new Set(['image/jpeg', 'image/png', 'image/webp', 'application/pdf']);
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 }, // 5MB
  fileFilter: (req, file, cb) => {
    if (!ALLOWED_MIME.has(file.mimetype)) return cb(new Error('Only JPG, PNG, WEBP or PDF receipts are allowed'));
    cb(null, true);
  },
});

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function validatePerson(p, label) {
  const errors = [];
  if (!p.fullName?.trim())                errors.push(`${label}: full name is required`);
  if (!EMAIL_RE.test(p.email || ''))       errors.push(`${label}: valid email is required`);
  return errors;
}

function validate(b) {
  const errors = [];
  if (!ev.pricing[b.category])                              errors.push('valid registration category required');
  if (!ev.packages[b.packageType])                          errors.push('valid package type required');
  else if (ev.closedPackages.includes(b.packageType))       errors.push(`Registration for ${ev.packages[b.packageType]} is closed`);
  if (!['MAAD_MEMBER', 'NON_MEMBER'].includes(b.membership)) errors.push('valid membership category required');
  else if (ev.pricing[b.category] && ev.packages[b.packageType] && ev.pricing[b.category][b.packageType]?.[b.membership] === undefined) {
    errors.push('This category requires MAAD membership');
  }
  if (!['BILLPLZ', 'MANUAL_RECEIPT'].includes(b.paymentMethod)) errors.push('valid payment method required');
  if (!b.consentTnc || b.consentTnc === 'false')   errors.push('Terms & Conditions consent required');
  if (!b.consentPdpa || b.consentPdpa === 'false') errors.push('PDPA consent required');

  const primary = b.primary || {};
  errors.push(...validatePerson(primary, 'Delegate'));
  if ((primary.phoneMobile || '').replace(/[\s\-()+]/g, '').length < 9) errors.push('Delegate: valid mobile number required');
  if (!primary.addressPractice?.trim()) errors.push('Delegate: address of practice is required');
  return { errors };
}

router.post('/', upload.single('receipt'), async (req, res) => {
  try {
    // multipart/form-data sends nested objects as JSON strings
    const b = { ...req.body };
    if (typeof b.primary === 'string')      b.primary = JSON.parse(b.primary);

    // 1. Validate
    const { errors } = validate(b);
    if (b.paymentMethod === 'MANUAL_RECEIPT' && !req.file) {
      errors.push('Payment receipt file is required for bank transfer');
    }
    if (errors.length) {
      return res.status(400).json({ error: 'Validation failed', details: errors });
    }

    // 2. Pricing
    const tier = ev.getTier(b.category, b.packageType, b.membership);

    // 3. Capacity check
    const stats = await db.getStats();
    if (stats.totalAttendees + tier.pax > ev.capacity) {
      return res.status(409).json({ error: 'Not enough seats remaining', capacity: ev.capacity, seatsLeft: stats.seatsLeft });
    }
    if (b.packageType === 'LECTURE_WORKSHOP' && stats.workshopSeatsLeft < 1) {
      return res.status(409).json({ error: 'The hands-on workshop is full. Please choose the Lecture package.' });
    }

    // 4. Duplicate email (primary)
    const primaryEmail = (b.primary.email || '').trim().toLowerCase();
    if (await db.emailExists(primaryEmail)) {
      return res.status(409).json({ error: 'This email is already registered' });
    }

    // 5. Build attendee list
    const attendees = [
      {
        title:           b.primary.title?.trim()      || '',
        fullName:        b.primary.fullName.trim().toUpperCase(),
        email:           primaryEmail,
        phoneMobile:     b.primary.phoneMobile?.trim() || null,
        phoneOffice:     b.primary.phoneOffice?.trim() || null,
        institution:     b.primary.institution?.trim() || null,
        addressPractice: b.primary.addressPractice?.trim() || null,
        mdcNo:           b.primary.mdcNo?.trim() || null,
        foodPreference:  b.primary.foodPreference || 'Non-vegetarian',
      },
    ];

    // 6. Registration id + BillPlz bill (if applicable)
    const id = await db.nextId();
    let billId = null, billUrl = null;

    if (b.paymentMethod === 'BILLPLZ') {
      const bill = await billplz.createBill({
        id,
        name:  attendees[0].fullName,
        email: primaryEmail,
        phone: attendees[0].phoneMobile,
        fee:   tier.amount,
        categoryLabel: tier.label,
      });
      if (!bill.success) {
        return res.status(502).json({ error: 'Failed to create payment link', detail: bill.error });
      }
      billId  = bill.billId;
      billUrl = bill.billUrl;
    }

    const registration = {
      id,
      category:      b.category,
      packageType:   b.packageType,
      membership:    b.membership,
      categoryLabel: tier.label,
      paxCount:      tier.pax,
      totalAmount:   tier.amount,
      paymentMethod: b.paymentMethod,
      paid:          false,
      billId,
      billUrl,
      receiptData:     req.file ? req.file.buffer.toString('base64') : null,
      receiptMime:     req.file ? req.file.mimetype : null,
      receiptFilename: req.file ? req.file.originalname.slice(0, 250) : null,
      receiptStatus: b.paymentMethod === 'MANUAL_RECEIPT' ? 'PENDING' : null,
      consentTnc:    true,
      consentPdpa:   true,
    };

    // 7. Save (transactional)
    let saved;
    try {
      saved = await db.createRegistration(registration, attendees);
    } catch (e) {
      if (e.code === 'WORKSHOP_FULL') {
        return res.status(409).json({ error: 'The hands-on workshop is full. Please choose the Lecture package.' });
      }
      throw e;
    }

    // 8. Confirmation email — fire-and-forget
    mailer.sendRegistrationConfirmation(saved, saved.attendees[0])
      .catch(e => console.error('[REGISTER] Confirmation email failed:', e.message));

    // 9. Respond
    return res.status(201).json({
      success: true,
      id,
      categoryLabel: tier.label,
      totalAmount:   tier.amount,
      paymentMethod: b.paymentMethod,
      billUrl,
      message: b.paymentMethod === 'BILLPLZ'
        ? 'Registered. Redirecting to BillPlz for payment.'
        : 'Registered. Your receipt is pending manual verification.',
    });

  } catch (err) {
    console.error('[REGISTER]', err);
    if (err.message?.includes('Invalid package') || err.message?.includes('Invalid pricing')) {
      return res.status(400).json({ error: err.message });
    }
    return res.status(500).json({ error: 'Server error', detail: err.message });
  }
});

module.exports = router;
