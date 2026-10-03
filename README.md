# open-wallet

Self-hosted personal wealth tracking. Double-entry bookkeeping, a unified chart
of accounts, several households per instance.

![Overview of open-wallet, with fictitious data](docs/demo.gif)

- **Transactions**: fast keyboard entry, splits, transfers, filters in the URL,
  saved views, CSV and JSON export.
- **Accounts**: balances derived from ledger entries, bank reconciliation.
- **Analysis**: net worth, cash flow, breakdown by category.
- **Budgets** per category, with rollover.
- **Itemized receipts**, with price history.
- **MCP server** protected by OAuth 2.1, to query your accounts from a
  compatible assistant.

## Host your instance

You need Docker and Docker Compose.

```bash
cd self-host
cp .env.example .env            # then fill in the two secrets
docker compose up -d --build
docker compose exec api node dist/scripts/manage-user.js \
  --email you@example.com --tenant home
```

The last command creates the first account and shows its password **only once**.
The application answers on <http://localhost:8080>, and migrations run on their
own at every start.

Domain, TLS and SSO are set in [`.env`](self-host/.env.example). Read
[`SECURITY.md`](SECURITY.md) before exposing the instance.

## Develop

You need Node 24, pnpm and Docker.

```bash
pnpm install
cp .env.example .env            # then fill in SESSION_SECRET
pnpm infra:up                   # PostgreSQL and Redis
pnpm --filter @open-wallet/db db:deploy
pnpm --filter @open-wallet/api user:set -- --email you@example.com --tenant home
pnpm dev                        # http://localhost:3000
```

| Command | Effect |
|---|---|
| `pnpm check` · `pnpm typecheck` · `pnpm test` | Checks |
| `pnpm --filter @open-wallet/db db:migrate` | Creates a migration |

## License

[AGPL-3.0](LICENSE). A modified version offered online must stay open.
