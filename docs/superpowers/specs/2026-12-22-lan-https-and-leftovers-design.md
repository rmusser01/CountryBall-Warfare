# LAN HTTPS and 8c leftovers: short design

Backlog: TASK-16 (HTTPS on the LAN server) and TASK-23 (Piece 8c's two deferred minors). TASK-15 (the owner's playtest) is not part of this work.

## Why
- **TASK-16:** browsers allow the microphone only on https or localhost. Today only the host can record victory and loser clips, so friends on the LAN can't.
  The owner hosts LAN games mainly from a **Linux server**, which may have no desktop.
- **TASK-23:** two rough edges the Piece 8c review left behind.

## Goals
- LAN players can record clips, which means the page is a secure context.
- There is a documented way for players to trust the certificate, so the browser warning goes away.
- One command makes the certificate on Linux (OpenSSL) and on macOS (LibreSSL), with no new dependency.

## Non-goals
- A real public certificate such as Let's Encrypt. The VPS deploy already gets TLS from Apache.
- Serving http and https at the same time, or redirecting http to https.
- mkcert, a Chrome flag, or any per-browser setting.

## Anti-goals
- A certificate players trust that could vouch for real websites if its key leaked.
- Breaking the VPS deploy, which runs plain http behind Apache.

## Approaches (owner picked A)
- **A. `npm run lan-cert` plus automatic https.** A script makes the certificate with openssl, and the server uses it whenever it is present. Players click past the warning once, or trust the certificate to stop it.
- B. Same server switch, but the certificate is made with mkcert. Every player has to install mkcert's root certificate.
- C. No code. Each player sets a Chrome flag that treats the http address as secure. It works only in Chrome and has to be set per browser.

## Design
### TASK-16
- **The `npm run lan-cert` script** (`scripts/lan-cert.mjs`, node, calls `openssl`) writes to `<DATA_DIR>/tls/`. `DATA_DIR` resolves the same way as the server's: `DATA_DIR`, or else `~/.countryball-warfare/data`.
  - **A small private CA** (`ca.pem` and `ca-key.pem`), made once and reused on later runs.
    - It is limited by name constraints to private addresses only: 10/8, 172.16/12, 192.168/16, 127/8 and `localhost`. Even if its key leaked, it could not vouch for a real website.
    - It is valid for 10 years.
  - **A server certificate** (`cert.pem` and `key.pem`), signed by the CA.
    - It names every non-internal private IPv4 address on the machine (from `os.networkInterfaces()`), plus `127.0.0.1` and `localhost`.
    - It has `CA:FALSE`, `serverAuth`, and 825 days of validity, which macOS and iOS require.
    - It is remade on every run, so after an address change players keep trusting the same CA.
  - Private keys are written with mode 0600.
  - At the end the script prints the https URL or URLs, plus the CA download link.
- **The server** (`server/index.ts`):
  - When `<DATA_DIR>/tls/cert.pem` and `key.pem` both exist, it serves https and wss on the same port and logs the https URL. Otherwise nothing changes.
  - When TLS is on, `GET /lan-ca.pem` serves `ca.pem`, never a key, so players can download the CA from a headless server.
  - The client already switches to wss on an https page, so the client needs no change.
  - `ponytail:` ceiling: running lan-cert on a server behind a proxy (the VPS) would switch that server to https. The how-to says not to.
- **The how-to** (`docs/lan-https.md`), short:
  - Run `npm run lan-cert`, then `npm start`.
  - Players open `https://<ip>:8787` and click past the warning. That already makes recording work.
  - To stop the warning, players download `/lan-ca.pem` and trust it on Windows, macOS, Linux Chrome, Firefox, Android or iOS, one line each.
  - Re-run lan-cert after the address changes. Delete `tls/` to go back to http.

### TASK-23
1. When an edit tries to keep an uploaded file the server no longer has, the server drops that one key instead of refusing the whole edit. A media key is kept only if it equals the server's current value, so an edit still never adds or swaps uploads.
2. "Delete failed." and "Saved to your library, but the team is full." show on the status line of the team card where the click happened, instead of in the custom-maps box.

## Checks
- **Unit tests:**
  - lan-cert really runs openssl and produces a CA plus a server certificate, with the expected addresses and constraints.
  - The server serves https when the files are present, and `/lan-ca.pem` works.
  - The server drops the stale media key instead of refusing.
  - The notice lands on the team card.
- **Browser check** (controller):
  - Headless Chrome against a TLS scratch server reports `isSecureContext === true` and has `getUserMedia`.
  - An online room works over wss.
- **Linux:** running lan-cert in a Linux container needs a node image download, which the owner will be asked about first. Without it, Linux OpenSSL is covered only by the flags being standard since OpenSSL 1.1.1.

## Left to the builder
- The exact openssl arguments and the script structure.
- How tests make a temporary `DATA_DIR`.
