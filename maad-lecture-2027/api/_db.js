// MariaDB / MySQL access (mysql2). Credentials come from environment variables only.
const mysql = require('mysql2/promise');
const env = process.env;
let pool;

function db() {
  if (!pool) {
    pool = mysql.createPool({
      host: env.DB_HOST || 'localhost',
      port: Number(env.DB_PORT || 3306),
      user: env.DB_USER,
      password: env.DB_PASSWORD,
      database: env.DB_NAME,
      charset: 'utf8mb4',
      timezone: 'Z',
      decimalNumbers: true,
      waitForConnections: true,
      connectionLimit: 3,
      ssl: env.DB_SSL === 'true' ? { rejectUnauthorized: false } : undefined,
    });
    pool.pool.on('connection', c => c.query("SET time_zone = '+00:00'"));
  }
  return pool;
}

const q = async (sql, params) => (await db().query(sql, params))[0];   // rows
const x = async (sql, params) => (await db().query(sql, params))[0];   // OkPacket for writes

const normReg = r => r && ({ ...r, paid: !!r.paid, consent_tnc: !!r.consent_tnc, consent_pdpa: !!r.consent_pdpa });
const normAtt = a => a && ({ ...a, is_primary: !!a.is_primary, checked_in: !!a.checked_in });

module.exports = { db, q, x, normReg, normAtt };
