// server/services/qr.js
'use strict';

const QRCode = require('qrcode');

const QR_OPTS = {
  errorCorrectionLevel: 'M',
  margin: 4,
  width:  480,
  color:  { dark: '#000000', light: '#ffffff' },
};

/** Payload encoded in the QR: short on purpose (a 24-character hash gives a large, easy-to-scan code).
 *  The kiosk also reads the older JSON payload {qr, id, name, event, v}. */
function buildPayload(attendee) {
  return 'MAAD2027:' + attendee.qrHash;
}

/** Returns base64 PNG string — for inline email embedding */
async function toBase64(attendee) {
  return QRCode.toDataURL(buildPayload(attendee), { ...QR_OPTS, type: 'image/png' });
}

/** Returns Buffer — for email attachment */
async function toBuffer(attendee) {
  return QRCode.toBuffer(buildPayload(attendee), { ...QR_OPTS, type: 'png' });
}

module.exports = { toBase64, toBuffer, buildPayload };
