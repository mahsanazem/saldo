import { cryptoWallet } from './crypto.mjs';

const get = id => document.getElementById(id);
const isDemo = location.hostname.endsWith('.github.io');
const displayDate = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium' });
const formatNumber = new Intl.NumberFormat('en-US', { maximumFractionDigits: 18 });
const amount = (value, unit) => formatNumber.format(value) + ' ' + unit;

async function api(path, body) {
  if (isDemo && path.startsWith('crypto?')) {
    const query = new URLSearchParams(path.slice('crypto?'.length));
    return cryptoWallet(query.get('network'), query.get('address'), async url => {
      try {
        const response = await fetch(url, { signal: AbortSignal.timeout(12000) });
        if (!response.ok) throw new Error();
        return await response.json();
      } catch {
        throw new Error('Could not load data from the blockchain provider. Try again.');
      }
    });
  }
  const response = await fetch('/api/' + path, body === undefined ? {} : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error);
  return data;
}

function row(container, label, value, detail, link) {
  const line = document.createElement('div');
  const description = document.createElement('span');
  const title = document.createElement(link ? 'a' : 'span');
  title.textContent = label;
  if (link) {
    title.href = link;
    title.target = '_blank';
    title.rel = 'noopener noreferrer';
  }
  description.append(title);
  if (detail) {
    const meta = document.createElement('small');
    meta.textContent = detail;
    description.append(meta);
  }
  const number = document.createElement('b');
  number.dir = 'ltr';
  number.textContent = value;
  line.append(description, number);
  container.append(line);
}

function rowDetail(date, status) {
  const time = date && new Date(date);
  return [time && Number.isFinite(time.getTime()) && displayDate.format(time), status].filter(Boolean).join(' · ');
}

function selectOptions(element, options) {
  element.replaceChildren(...options.map(({ value, label }) => new Option(label, value)));
}

async function run(button, status, task) {
  button.disabled = true;
  status.textContent = 'Loading…';
  try {
    await task();
    status.textContent = '';
  } catch (error) {
    status.textContent = error.message;
  } finally {
    button.disabled = false;
  }
}

function showTab() {
  const isBank = location.hash === '#bank';
  get('bank').hidden = !isBank;
  get('crypto').hidden = isBank;
  get(isBank ? 'bank-link' : 'crypto-link').setAttribute('aria-current', 'page');
  get(isBank ? 'crypto-link' : 'bank-link').removeAttribute('aria-current');
}
window.addEventListener('hashchange', showTab);
showTab();

get('network').addEventListener('change', () => {
  get('address').placeholder = get('network').value === 'btc' ? 'bc1…' : '0x…';
});
get('wallet-form').addEventListener('submit', event => {
  event.preventDefault();
  const network = get('network').value;
  let address = get('address').value.trim();
  if (network === 'btc' && address.startsWith('BC1')) address = address.toLowerCase();
  const params = new URLSearchParams({ network, address });
  const history = get('crypto-history');
  get('crypto-balance').textContent = '—';
  get('crypto-source').textContent = '';
  history.textContent = 'Loading transactions…';
  run(event.submitter, get('crypto-status'), async () => {
    const data = await api('crypto?' + params);
    get('crypto-balance').textContent = amount(data.balance, data.unit);
    get('crypto-source').textContent = data.source + (network === 'btc' ? ' · Confirmed balance' : ' · Native ETH balance');
    history.textContent = data.transactions.length ? '' : 'No transactions found for this address.';
    for (const tx of data.transactions) {
      row(history, tx.id.slice(0, 12) + '…', amount(tx.amount, data.unit), rowDetail(tx.date, tx.status), tx.link);
    }
  });
});

const bankStatus = get('bank-status');
let accountRequest = 0;
const balances = get('bank-balances');
const bankHistory = get('bank-history');
async function loadAccount() {
  const request = ++accountRequest;
  balances.textContent = 'Loading…';
  bankHistory.textContent = 'Loading…';
  try {
    const data = await api('bank/account?' + new URLSearchParams({ id: get('account').value }));
    if (request !== accountRequest) return;
    balances.textContent = data.balances.length ? '' : 'The bank did not return a balance.';
    for (const balance of data.balances) row(balances, balance.type, amount(balance.amount, balance.currency));
    bankHistory.textContent = data.transactions.length ? '' : 'No transactions found for this period.';
    for (const tx of data.transactions) row(bankHistory, tx.label, amount(tx.amount, tx.unit), rowDetail(tx.date, tx.status));
  } catch (error) {
    if (request !== accountRequest) return;
    balances.textContent = 'Balance unavailable.';
    bankHistory.textContent = 'Account activity unavailable.';
    bankStatus.textContent = error.message;
  }
}

async function initBank() {
  try {
    const data = await api('bank/status');
    if (!data.configured) {
      get('banks-form').hidden = true;
      bankStatus.textContent = 'Set up Enable Banking using the project guide to connect an account.';
      return;
    }
    if (data.accounts.length) {
      get('banks-form').hidden = true;
      get('bank-connected').hidden = false;
      selectOptions(get('account'), data.accounts.map(item => ({ value: item.id, label: item.label })));
      await loadAccount();
    }
    if (new URLSearchParams(location.search).get('bank') === 'failed') {
      bankStatus.textContent = 'Bank authorization was not completed. Try again.';
    }
    if (location.search) history.replaceState(null, '', '/' + location.hash);
  } catch (error) {
    bankStatus.textContent = error.message;
  }
}
if (isDemo) {
  get('mode-label').textContent = 'Public demo';
  get('bank-intro').textContent = 'Explore a sample bank account with fictional balances and transactions.';
  get('banks-form').hidden = true;
  get('banks-form').parentElement.querySelector('h2').textContent = 'Sample Account';
  const accountLabel = document.createElement('p');
  accountLabel.textContent = 'Everyday Checking · EUR';
  get('banks-form').before(accountLabel);
  balances.replaceChildren();
  row(balances, 'Available balance', amount(2480.50, 'EUR'));
  bankHistory.replaceChildren();
  const sampleTransactions = [
    { label: 'Salary', value: 2600, daysAgo: 2 },
    { label: 'Grocery store', value: -48.20, daysAgo: 3 },
    { label: 'Monthly transit pass', value: -63, daysAgo: 6 },
  ];
  for (const tx of sampleTransactions) {
    const date = new Date(Date.now() - tx.daysAgo * 86400000);
    row(bankHistory, tx.label, amount(tx.value, 'EUR'), rowDetail(date, 'Sample'));
  }
}
get('account').addEventListener('change', () => { bankStatus.textContent = ''; loadAccount(); });
get('bank-refresh').addEventListener('click', () => { bankStatus.textContent = ''; loadAccount(); });
get('banks-form').addEventListener('submit', event => {
  event.preventDefault();
  get('bank-connect').hidden = true;
  run(event.submitter, bankStatus, async () => {
    const country = get('country').value.toUpperCase();
    const names = await api('bank/providers?' + new URLSearchParams({ country }));
    if (!names.length) throw new Error('No banks found for this country.');
    selectOptions(get('provider'), names.map(name => ({ value: name, label: name })));
    get('bank-connect').dataset.country = country;
    get('bank-connect').hidden = false;
  });
});
get('bank-connect').addEventListener('submit', event => {
  event.preventDefault();
  run(event.submitter, bankStatus, async () => {
    const data = await api('bank/connect', { country: event.currentTarget.dataset.country, name: get('provider').value });
    location.assign(data.url);
  });
});
get('bank-disconnect').addEventListener('click', event => {
  run(event.currentTarget, bankStatus, async () => {
    await api('bank/disconnect', {});
    location.reload();
  });
});

const authStatus = get('auth-status');
const demoEmail = 'demo@saldo.example';
const demoPassword = 'SaldoDemo2026';
let registering = false;

function showDashboard() {
  get('auth-screen').hidden = true;
  get('dashboard-nav').hidden = false;
  get('dashboard').hidden = false;
}

function showSignIn() {
  get('auth-screen').hidden = false;
  get('dashboard-nav').hidden = true;
  get('dashboard').hidden = true;
}

get('auth-toggle').addEventListener('click', () => {
  registering = !registering;
  get('auth-title').textContent = registering ? 'Create an Account' : 'Sign in';
  get('auth-submit').textContent = registering ? 'Create Account' : 'Sign In';
  get('auth-toggle').textContent = registering ? 'Back to Sign In' : 'Create an Account';
  get('auth-password').autocomplete = registering ? 'new-password' : 'current-password';
  authStatus.textContent = '';
});

get('auth-form').addEventListener('submit', event => {
  event.preventDefault();
  if (isDemo) {
    if (get('auth-email').value.trim().toLowerCase() !== demoEmail || get('auth-password').value !== demoPassword) {
      authStatus.textContent = 'Use the sample email and password shown below.';
      return;
    }
    event.currentTarget.reset();
    authStatus.textContent = '';
    showDashboard();
    return;
  }
  const action = registering ? 'register' : 'login';
  run(event.submitter, authStatus, async () => {
    await api('auth/' + action, { email: get('auth-email').value, password: get('auth-password').value });
    location.reload();
  });
});

get('auth-logout').addEventListener('click', event => {
  if (isDemo) {
    showSignIn();
    return;
  }
  run(event.currentTarget, get('logout-status'), async () => {
    await api('auth/logout', {});
    location.replace('./');
  });
});

async function initAuth() {
  if (isDemo) {
    get('auth-title').textContent = 'Demo Sign In';
    get('auth-form').hidden = false;
    get('auth-toggle').hidden = true;
    get('demo-description').hidden = false;
    get('demo-fill').addEventListener('click', () => {
      get('auth-email').value = demoEmail;
      get('auth-password').value = demoPassword;
      get('auth-submit').focus();
    });
    authStatus.textContent = '';
    return;
  }
  try {
    const data = await api('auth/session');
    if (data.email) {
      showDashboard();
      await initBank();
    } else {
      get('auth-form').hidden = false;
    }
    authStatus.textContent = '';
  } catch {
    authStatus.textContent = 'Could not reach the server. Reload to try again.';
  }
}

initAuth();
