# Security

open-wallet handles financial data. Please report vulnerabilities **privately**,
never in a public issue.

Open the repository's *Security* tab, then *Report a vulnerability*. Describe the
version, the steps to reproduce and the effect you observed, without attaching
any real data.

Only the latest published version receives fixes.

## Exposing an instance

- Serve over HTTPS as soon as the instance leaves the local machine: the session
  cookie is only marked `Secure` when `APP_URL` starts with `https://`.
- Publish neither PostgreSQL nor Redis. The compose file in `self-host/` does not.
- Back up the database and keep the backups encrypted.
- The API trusts **one** proxy in front of it for the client's address. Adding a
  second one breaks the throttling of sign-in attempts.
