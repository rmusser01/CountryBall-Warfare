---
id: TASK-16
title: 'HTTPS on the LAN server'
status: Done
created_date: 2026-12-20 10:22
labels:
- backlog
- multiplayer
priority: low
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Browsers only allow microphone recording on secure origins, so today only the host (localhost) can record clips. From the roadmap spec §5 Backlog.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 LAN players can record clips (secure context), with a documented way to trust the certificate
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:IMPLEMENTATION_NOTES:BEGIN -->

<!-- SECTION:IMPLEMENTATION_NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Closed without code (owner, 2026-12-22). AC #1 is left unticked on purpose: on a bare-LAN `npm start` (http://<ip>:8787) guests still cannot record; record on the host or play via https://rmusser.net/game/polandball/. the game is hosted on the rmusser.net Linux server, where Apache serves it over https with the site's certificate (deploy/apache-polandball.conf proxies /game/polandball/ and /ws). Checked: https://rmusser.net/game/polandball/ returns 200 with a valid certificate and no Permissions-Policy or CSP header blocking the microphone, so the page is a secure context and recording works for every player. If a bare-IP home LAN host is ever needed, the fallback design is in docs/superpowers/specs/2026-12-22-lan-https-and-leftovers-design.md (npm run lan-cert: a private CA name-constrained to private ranges and localhost, an 825-day server certificate, /lan-ca.pem for download).

<!-- SECTION:FINAL_SUMMARY:END -->

## Definition of Done
<!-- DOD:BEGIN -->
<!-- DOD:END -->
