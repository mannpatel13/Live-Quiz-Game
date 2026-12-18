import crypto from 'node:crypto';
import db from './db.js';

function getAuthSecret() {
  const row = db
    .prepare("SELECT value FROM app_settings WHERE key = 'auth_secret'")
    .get();
  if (row?.value) return row.value;
  const created = crypto.randomBytes(32).toString('hex');
  db.prepare(
    "INSERT OR IGNORE INTO app_settings (key, value) VALUES ('auth_secret', ?)"
  ).run(created);
  return created;
}

export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password, storedHash) {
  if (!storedHash || !storedHash.includes(':')) return false;
  const [salt, keyHex] = storedHash.split(':');
  const expected = Buffer.from(keyHex, 'hex');
  const actual = crypto.scryptSync(String(password), salt, 64);
  if (expected.length !== actual.length) return false;
  return crypto.timingSafeEqual(expected, actual);
}

export function signHostToken({ hostId, username }) {
  const payload = {
    hostId,
    username,
    exp: Date.now() + 24 * 60 * 60 * 1000, // 24 hours
  };
  const data = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto
    .createHmac('sha256', getAuthSecret())
    .update(data)
    .digest('base64url');
  return `${data}.${sig}`;
}

export function verifyHostToken(token) {
  try {
    if (!token || typeof token !== 'string' || !token.includes('.')) return null;
    const [data, sig] = token.split('.');
    const expectedSig = crypto
      .createHmac('sha256', getAuthSecret())
      .update(data)
      .digest('base64url');
    const a = Buffer.from(sig);
    const b = Buffer.from(expectedSig);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;

    const payload = JSON.parse(Buffer.from(data, 'base64url').toString('utf8'));
    if (!payload?.hostId || !payload?.username || !payload?.exp) return null;
    if (Date.now() > payload.exp) return null;
    return payload;
  } catch {
    return null;
  }
}

export function requireHostAuth(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  const verified = verifyHostToken(token);
  if (!verified) {
    return res
      .status(401)
      .json({ error: 'Host authentication required. Please log in.' });
  }
  req.hostUser = verified;
  next();
}
