# Deploying CountryBall Warfare at `https://rmusser.net/game/polandball/`

## Production Setup (`rmusser.net` — Apache2 + systemd)

The live deployment runs on `rmusser.net` (`root@rmusser.net`) in `/opt/countryball-warfare` using:
- Isolated Node 22 runtime at `/opt/node-v22/bin/node` (leaves system Node untouched)
- `systemd` unit `/etc/systemd/system/countryball-warfare.service` (from `deploy/countryball-warfare.service`) listening on `127.0.0.1:8787`
- Apache2 reverse proxy snippet `/etc/apache2/conf-available/countryball-warfare-polandball.conf` (from `deploy/apache-polandball.conf`), included in `/etc/apache2/sites-available/000-default-le-ssl.conf`
- Shared library storage at `/opt/countryball-warfare/data` with `LIBRARY_READ_ONLY=1` (public read-only; players save their own maps locally in browser storage)

### Updating the Live Site

From your local checkout:

```bash
./deploy.sh
```

`deploy.sh` runs `npm run typecheck`, `npm test`, builds `VITE_BASE_PATH=/game/polandball/ npm run build`, rsyncs `dist/` and `dist-server/` to `/opt/countryball-warfare`, reinstalls prod dependencies, restarts `countryball-warfare.service`, and checks `/healthz`.

A restart ends every match being played (rooms live only in the server's memory), so `deploy.sh` reads the live match count from `/healthz` and stops if it is not zero. Deploy later, or run `DEPLOY_OVER_MATCHES=1 ./deploy.sh`: players are then warned and the old server runs for 30 more seconds before it exits. During those 30 seconds a freshly loaded page is told to reload. Any restart (including `systemctl restart`) warns players the same way.

### Optional: Admin Writes to the Shared Library

Create `/opt/countryball-warfare/.env` on the VPS (owned by `root:www-data`, mode `640`):

```env
LIBRARY_READ_ONLY=1
LIBRARY_WRITE_TOKEN=your-long-random-secret
```

Restart the service (`sudo systemctl restart countryball-warfare`), then pass `Authorization: Bearer <token>` on `PUT` / `POST` / `DELETE` requests to `https://rmusser.net/game/polandball/api/library/...`.

### Useful VPS Commands

```bash
ssh root@rmusser.net 'systemctl status countryball-warfare --no-pager'
ssh root@rmusser.net 'journalctl -u countryball-warfare -n 50 --no-pager'
```

---

## Alternative: Docker Compose + Nginx

For Docker/Nginx hosts, `Dockerfile`, `docker-compose.yml`, and `deploy/nginx-polandball.conf` are also included:

```bash
docker compose up -d --build
```
