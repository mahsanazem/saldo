import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const derive = promisify(scrypt);
const db = new DatabaseSync(process.env.SALDO_DB_PATH || fileURLToPath(new URL('./saldo.sqlite', import.meta.url)));
db.exec(`
  PRAGMA busy_timeout = 5000;
  PRAGMA foreign_keys = ON;
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY,
    email TEXT NOT NULL UNIQUE,
    salt TEXT NOT NULL,
    password_hash TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS login_sessions (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS login_session_expiration ON login_sessions(expires);
`);

const findUser = db.prepare('SELECT * FROM users WHERE email = ?');
const addUser = db.prepare('INSERT INTO users (email, salt, password_hash) VALUES (?, ?, ?) ON CONFLICT(email) DO NOTHING');
const findSession = db.prepare('SELECT users.email FROM login_sessions JOIN users ON users.id = user_id WHERE token_hash = ? AND expires > ?');
const addSession = db.prepare('INSERT INTO login_sessions VALUES (?, ?, ?)');
const deleteSession = db.prepare('DELETE FROM login_sessions WHERE token_hash = ?');
const deleteExpired = db.prepare('DELETE FROM login_sessions WHERE expires <= ?');
const hashToken = token => createHash('sha256').update(token).digest('hex');
const fallbackSalt = randomBytes(16).toString('hex');
const fallbackHash = randomBytes(64);
const sessionAge = 86400;
const cookie = (token, maxAge) => `saldo_auth=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAge}`;
let windowStart = 0;
let attempts = 0;

function fail(status, message) {
  throw Object.assign(new Error(message), { status });
}

export function loginSession(req, now) {
  const token = /(?:^|;\s*)saldo_auth=([a-f0-9]{64})(?:;|$)/.exec(req.headers.cookie || '')?.[1];
  if (!token) return null;
  const id = hashToken(token);
  const user = findSession.get(id, now);
  return user ? { id, email: user.email } : null;
}

export function logout(session) {
  if (session) deleteSession.run(session.id);
  return cookie('', 0);
}

export async function authenticate(body, mode, previous, now) {
  const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
  const password = body?.password;
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
      typeof password !== 'string' || password.length < 12 || password.length > 256) {
    fail(400, 'Enter a valid email address and a password of 12 to 256 characters.');
  }
  if (now - windowStart >= 60000) {
    windowStart = now;
    attempts = 0;
  }
  attempts += 1;
  if (attempts > 10) fail(429, 'Too many sign-in attempts. Try again in a minute.');

  let user;
  if (mode === 'register') {
    const salt = randomBytes(16).toString('hex');
    const hash = await derive(password, salt, 64);
    if (!addUser.run(email, salt, hash.toString('hex')).changes) {
      fail(409, 'An account already uses this email. Sign in instead.');
    }
    user = findUser.get(email);
  } else {
    user = findUser.get(email);
    const hash = await derive(password, user?.salt || fallbackSalt, 64);
    const expected = user ? Buffer.from(user.password_hash, 'hex') : fallbackHash;
    if (!timingSafeEqual(hash, expected) || !user) fail(401, 'Email or password is incorrect.');
  }
  const token = randomBytes(32).toString('hex');
  db.exec('BEGIN IMMEDIATE');
  try {
    deleteExpired.run(now);
    if (previous) deleteSession.run(previous.id);
    addSession.run(hashToken(token), user.id, now + sessionAge * 1000);
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  return cookie(token, sessionAge);
}
