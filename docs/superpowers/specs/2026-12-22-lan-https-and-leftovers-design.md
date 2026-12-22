# LAN HTTPS and 8c leftovers: short design

Covers backlog TASK-16 (HTTPS on the LAN server) and TASK-23 (Piece 8c's two deferred minors). TASK-15, the owner's playtest, is not part of this work.

## TASK-16: closed without code (owner: case 1)
- **Why it existed:** browsers allow the microphone only on https or localhost, so only the host could record victory and loser clips.
- **Owner's answer:** the game is hosted mainly on the rmusser.net Linux server (the `deploy.sh` target). Apache already serves it over https with the site's certificate; `deploy/apache-polandball.conf` proxies `/game/polandball/` and its `/ws`.
- **Checked on 2026-12-22:** `curl https://rmusser.net/game/polandball/` returns 200 with a valid certificate. No `Permissions-Policy` or CSP header blocks the microphone, so the page is a secure context and recording works.
- **Options considered and dropped:**
  - A. A `npm run lan-cert` script with a private CA and automatic https. Only needed when players connect by a bare IP address.
  - B. mkcert.
  - C. A per-browser Chrome flag.
  - Using an existing certificate is what case 1 already does, through Apache.
- **If a bare-IP home LAN host is ever needed:** option A is the fallback. Its notes: trust a private CA limited by name constraints to private ranges and localhost, signed server certificates with an 825-day lifetime, and `/lan-ca.pem` served for download.

## TASK-23
### 1. A stale upload in a lobby roster edit
- **The bug:** two dropdown edits that each drop an upload, made within one round trip, get the second refused with `MEDIA_NOT_ALLOWED`. The second patch still carries the upload that the first one removed.
- **The rule** in `GameRoom.handleUpdateTeamRoster`, for each media key in a patch:
  - If the server has no value for the key, it is dropped quietly. That covers the stale case, and a would-be add is dropped too.
  - If it equals the server's value, it is kept.
  - If it differs from a value the server has (a swap), the whole edit is still refused with `MEDIA_NOT_ALLOWED`, as today.
- Media still only enters through `load_library_team`. The client doesn't change.

### 2. Setup notices next to the control
- **Messages:** "Delete failed." for a country, renamed `Country delete failed.` because it now shares a line with team-library messages; and "Saved to your library, but the team is full."
- **Where:** both show on the status line (`.team-library-status`) of the team card whose picker was used, instead of in the custom-maps notice.
  - They are written to the live line only, not stored, so they clear on the next re-render, like "Saved ✓".
  - The full-team message is written after the re-render that follows the save.
  - When the card has no status line (the team library is offline), they fall back to the custom-maps notice.

## Approaches for TASK-23
Each item has one sensible fix:
- For 1, the alternative is client-side tracking of patches in flight, which is more code for the same result.
- For 2, the alternative is a new per-card notice element, but the card already has a status line.
