import { cryptoWallet } from './docs/crypto.mjs';
import { authenticate, loginSession, logout } from './auth.mjs';
import { createServer } from 'node:http';
import { randomUUID, sign } from 'node:crypto';
import { readFile } from 'node:fs/promises';

const port = Number(process.env.PORT || 4173);
const origin = `http://127.0.0.1:${port}`;
const callback = process.env.BANK_REDIRECT_URL || origin + '/bank/callback';
const appId = process.env.BANK_APP_ID;
const key = appId && process.env.BANK_KEY_FILE
  ? await readFile(process.env.BANK_KEY_FILE) : null;
const sessions = new Map();
const files = { '/': ['index.html', 'text/html'], '/style.css': ['style.css', 'text/css'], '/app.js': ['app.js', 'text/javascript'], '/crypto.mjs': ['crypto.mjs', 'text/javascript'] };

function fail(status, message) {
  throw Object.assign(new Error(message), { status });
}

async function upstream(url, options = {}) {
  try {
    const response = await fetch(url, { ...options, signal: AbortSignal.timeout(12000) });
    if (!response.ok) fail(502, `The data provider returned an error (${response.status}).`);
    return await response.json();
  } catch (error) {
    if (error.status) throw error;
    fail(502, 'Could not reach the data provider. Try again.');
  }
}

async function bank(path, body) {
  if (!key) fail(503, 'Set up Enable Banking using the project guide.');
  const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  const iat = Math.floor(Date.now() / 1000);
  const unsigned = encode({ typ: 'JWT', alg: 'RS256', kid: appId }) + '.' +
    encode({ iss: 'enablebanking.com', aud: 'api.enablebanking.com', iat, exp: iat + 300 });
  return upstream('https://api.enablebanking.com' + path, {
    method: body ? 'POST' : 'GET',
    headers: {
      Authorization: 'Bearer ' + unsigned + '.' + sign('RSA-SHA256', Buffer.from(unsigned), key).toString('base64url'),
      'Content-Type': 'application/json',
    },
    body: body && JSON.stringify(body),
  });
}


async function jsonBody(req) {
  let body = '';
  for await (const chunk of req) {
    body += chunk;
    if (body.length > 4096) fail(413, 'Request is too large.');
  }
  try { return JSON.parse(body); } catch { fail(400, 'Invalid request.'); }
}

createServer(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Content-Security-Policy', "default-src 'self'; frame-ancestors 'none'; base-uri 'none'");
  const json = (body, status = 200) => {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(body));
  };
  try {
    if (req.headers.host !== new URL(origin).host) return json({ error: 'Invalid server address.' }, 403);
    if (req.method === 'POST' && req.headers.origin !== origin) return json({ error: 'Invalid request origin.' }, 403);
    const { pathname, searchParams } = new URL(req.url, origin);
    const now = Date.now();
    if (req.method === 'GET' && Object.hasOwn(files, pathname)) {
      const [file, type] = files[pathname];
      res.writeHead(200, { 'Content-Type': type + '; charset=utf-8' });
      return res.end(await readFile(new URL('./docs/' + file, import.meta.url)));
    }
    const auth = loginSession(req, now);
    const sid = auth?.id;
    for (const [id, entry] of sessions) if (entry.expires <= now) sessions.delete(id);
    const session = sessions.get(sid);
    if (req.method === 'GET' && pathname === '/api/auth/session') {
      return json({ email: auth?.email || null });
    }
    if (req.method === 'POST' && ['/api/auth/register', '/api/auth/login'].includes(pathname)) {
      const loginCookie = await authenticate(await jsonBody(req), pathname.split('/').pop(), auth, now);
      sessions.delete(sid);
      res.setHeader('Set-Cookie', loginCookie);
      return json({ signedIn: true });
    }
    if (req.method === 'POST' && pathname === '/api/auth/logout') {
      sessions.delete(sid);
      res.setHeader('Set-Cookie', logout(auth));
      return json({ signedOut: true });
    }
    if (!auth) {
      if (pathname === '/bank/callback') {
        res.writeHead(303, { Location: '/?bank=failed#bank' });
        return res.end();
      }
      fail(401, 'Sign in to continue.');
    }
    if (req.method === 'GET' && pathname === '/api/crypto') {
      return json(await cryptoWallet(searchParams.get('network'), searchParams.get('address') || '', upstream));
    }
    if (req.method === 'GET' && pathname === '/api/bank/status') {
      return json({ configured: Boolean(key), accounts: session?.accounts || [] });
    }
    if (req.method === 'GET' && pathname === '/api/bank/providers') {
      const country = searchParams.get('country');
      if (!/^[A-Z]{2}$/.test(country)) fail(400, 'Enter a two-letter country code.');
      const data = await bank('/aspsps?country=' + country);
      return json(data.aspsps.map(({ name }) => name).sort((a, b) => a.localeCompare(b)));
    }
    if (req.method === 'POST' && pathname === '/api/bank/connect') {
      const { country, name } = await jsonBody(req);
      if (!/^[A-Z]{2}$/.test(country) || typeof name !== 'string' || !name || name.length > 200) fail(400, 'Select a bank.');
      const state = randomUUID();
      const data = await bank('/auth', {
        access: { valid_until: new Date(now + 86400000).toISOString() },
        aspsp: { name, country }, state, redirect_url: callback, psu_type: 'personal',
      });
      if (new URL(data.url).protocol !== 'https:') fail(502, 'Invalid bank authorization URL.');
      sessions.set(sid, { state, name, expires: now + 600000 });
      return json({ url: data.url });
    }
    if (req.method === 'GET' && pathname === '/bank/callback') {
      let result = 'failed';
      if (session?.state && session.state === searchParams.get('state')) {
        delete session.state;
        const code = searchParams.get('code');
        if (code) {
          try {
            const data = await bank('/sessions', { code });
            session.accounts = (data.accounts || []).map((account, index) => {
              const id = typeof account === 'string' ? account : account?.uid;
              const iban = account?.account_id?.iban;
              return { id, label: session.name + ' • ' + (iban ? iban.slice(-4) : index + 1) };
            }).filter(account => account.id);
            session.expires = now + 86400000;
            result = session.accounts.length ? 'connected' : 'failed';
          } catch { sessions.delete(sid); }
        }
      }
      res.writeHead(303, { Location: '/?bank=' + result + '#bank' });
      return res.end();
    }
    if (req.method === 'GET' && pathname === '/api/bank/account') {
      const account = session?.accounts?.find(item => item.id === searchParams.get('id'));
      if (!account) fail(403, 'Reconnect your bank to view this account.');
      const path = '/accounts/' + encodeURIComponent(account.id);
      const dateFrom = new Date(now - 30 * 86400000).toISOString().slice(0, 10);
      const [balance, activity] = await Promise.all([bank(path + '/balances'), bank(path + '/transactions?date_from=' + dateFrom)]);
      return json({
        balances: balance.balances.map(item => ({ ...item.balance_amount, type: item.name || item.balance_type })),
        transactions: activity.transactions.slice(0, 25).map(item => ({
          label: item.remittance_information?.join(' · ') || item.creditor?.name || item.debtor?.name || 'Bank transaction',
          date: item.booking_date || item.value_date,
          amount: Number(item.transaction_amount.amount) * (item.credit_debit_indicator === 'DBIT' ? -1 : 1),
          unit: item.transaction_amount.currency, status: item.status,
        })),
      });
    }
    if (req.method === 'POST' && pathname === '/api/bank/disconnect') {
      sessions.delete(sid);
      return json({ disconnected: true });
    }
    return json({ error: 'Page not found.' }, 404);
  } catch (error) {
    if (!error.status) console.error(error);
    if (!res.headersSent) return json({ error: error.status ? error.message : 'A server error occurred.' }, error.status || 500);
    res.end();
  }
}).listen(port, '127.0.0.1', () => console.log('Saldo · ' + origin));
