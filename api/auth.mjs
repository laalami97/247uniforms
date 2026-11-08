import crypto from 'node:crypto';
import { q, one } from './db.mjs';
import { permsOf } from './perms.mjs';

const TOKEN_TTL_SECONDS = 60 * 60 * 24 * 14;
let secret;

async function getSecret() {
  if (secret) return secret;
  await q(
    `INSERT INTO app_settings (key, value) VALUES ('token_secret', $1) ON CONFLICT (key) DO NOTHING`,
    [crypto.randomBytes(48).toString('hex')]
  );
  secret = (await one(`SELECT value FROM app_settings WHERE key = 'token_secret'`)).value;
  return secret;
}

export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

export function verifyPassword(password, stored) {
  const [salt, hash] = String(stored).split(':');
  if (!salt || !hash) return false;
  const candidate = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(hash, 'hex');
  return expected.length === candidate.length && crypto.timingSafeEqual(candidate, expected);
}

export function tempPassword() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  const bytes = crypto.randomBytes(12);
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('');
}

const b64 = (s) => Buffer.from(s).toString('base64url');

export async function signToken(user) {
  const payload = b64(JSON.stringify({
    uid: user.id,
    exp: Math.floor(Date.now() / 1000) + TOKEN_TTL_SECONDS,
  }));
  const sig = crypto.createHmac('sha256', await getSecret()).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

export async function userFromToken(token) {
  if (!token) return null;
  const [payload, sig] = token.split('.');
  if (!payload || !sig) return null;
  const expected = crypto.createHmac('sha256', await getSecret()).update(payload).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  let data;
  try { data = JSON.parse(Buffer.from(payload, 'base64url').toString()); } catch { return null; }
  if (!data.uid || data.exp < Date.now() / 1000) return null;
  return one(
    `SELECT u.id, u.email, u.name, u.role, u.company_id, u.lang, u.must_change_password, u.permissions,
            c.name AS company_name
       FROM users u LEFT JOIN companies c ON c.id = u.company_id
      WHERE u.id = $1`,
    [data.uid]
  );
}

export function publicUser(u) {
  return {
    id: u.id,
    email: u.email,
    name: u.name,
    role: u.role,
    company_id: u.company_id,
    company_name: u.company_name || null,
    lang: u.lang,
    must_change_password: u.must_change_password,
    perms: permsOf(u),
    custom_perms: Array.isArray(u.permissions),
  };
}
