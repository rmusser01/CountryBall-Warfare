# Deploying CountryBall Warfare at `https://rmusser.net/game/polandball/`

## 1. Run with Docker Compose (on the VPS)

```bash
git clone https://github.com/rmusser01/CountryBall-Warfare.git
cd CountryBall-Warfare
docker compose up -d --build
```

Verify the container is healthy on loopback:

```bash
curl -s http://127.0.0.1:8787/healthz
# {"ok":true}
```

By default, `docker-compose.yml`:
- Builds the Vite bundle for `VITE_BASE_PATH=/game/polandball/`
- Binds only to `127.0.0.1:8787` (Nginx proxies external traffic)
- Persists shared library data in the `polandball-data` Docker volume (`/data`)
- Runs with `LIBRARY_READ_ONLY=1` so public visitors can browse shared maps/teams/countries and save their own custom maps locally in their browser without modifying server files

## 2. Configure Nginx

Add the `location` blocks from `deploy/nginx-polandball.conf` inside the HTTPS `server { ... }` block for `rmusser.net`, then test and reload:

```bash
sudo nginx -t && sudo systemctl reload nginx
```

## 3. Updating Later

```bash
cd CountryBall-Warfare
git pull origin main
docker compose up -d --build
```

## 4. Optional: Admin Writes to the Shared Library

To upload curated maps, teams, or custom countries while keeping public access read-only, create a `.env` file next to `docker-compose.yml`:

```env
LIBRARY_READ_ONLY=1
LIBRARY_WRITE_TOKEN=your-long-random-secret
```

Restart (`docker compose up -d`), then pass `Authorization: Bearer <token>` on `PUT` / `POST` / `DELETE` requests to `/game/polandball/api/library/...`.
