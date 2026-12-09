# Saldo

Saldo is a read-only dashboard for viewing cryptocurrency and bank balances and transactions. It requires Node.js 22 or later and has no package dependencies.

The [GitHub Pages demo](https://mahsanazem.github.io/saldo/) uses live blockchain data and a sample bank account. To connect a real bank, run the Node.js version locally.

```powershell
node server.mjs
```

Open http://127.0.0.1:4173/.

## Crypto Wallet

Enter a public address on Bitcoin or Ethereum mainnet. Saldo sends the address to Blockstream for Bitcoin or Blockscout for Ethereum. It shows the balance and up to 15 recent transactions. Ethereum coverage includes native ETH and standard transactions.

## Bank Accounts

Register an application with [Enable Banking](https://enablebanking.com/docs/api/quick-start/), store its PEM key outside the project, and register the callback URL in the provider's control panel. For a live bank account, the application and account need production access from Enable Banking.

```powershell
$env:BANK_APP_ID = 'application-id'
$env:BANK_KEY_FILE = 'C:\path\to\key.pem'
$env:BANK_REDIRECT_URL = 'http://127.0.0.1:4173/bank/callback'
node server.mjs
```

If the provider requires an HTTPS callback, use a registered HTTPS URL that redirects the browser to the local callback and preserves its query parameters. In Bank Accounts, enter your country code, choose a bank, and authorize access through the bank. Saldo displays the balances the bank provides and up to 25 transactions from the first page of the past 30 days.

Saldo keeps the bank session in memory. Disconnecting or stopping the server clears the local session. Use your bank's consent settings to revoke access.
