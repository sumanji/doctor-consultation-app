# Doctor Consultation MVP

A lightweight doctor/patient consultation application built with:

- **Frontend:** Vite, React, and TypeScript
- **Backend:** FastAPI and Python, managed with `uv`
- **Database:** SQLite
- **Calling:** LiveKit Cloud video and audio
- **Containerization:** Docker and Docker Compose
- **Static frontend server:** Nginx

This repository is an MVP. Before production use, complete a security review, add HTTPS, strengthen authentication/session handling, add backups, and meet applicable healthcare privacy requirements.

## 1. Prerequisites

For local development, install:

- Git
- Python 3.12 or newer
- [`uv`](https://docs.astral.sh/uv/)
- Node.js 20 or newer
- npm
- Docker Desktop, only for containerized execution or deployment
- A LiveKit Cloud account

Verify the tools:

```powershell
python --version
uv --version
node --version
npm --version
docker --version
docker compose version
```

For camera and microphone testing, use localhost or HTTPS. Browsers generally block media access on insecure non-localhost websites.

## 2. Create configuration

Run these commands from the repository root:

```powershell
Copy-Item .env.example .env
```

Open `.env` and replace the example values:

```dotenv
JWT_SECRET=replace-with-a-random-secret-at-least-32-characters-long
LIVEKIT_URL=wss://your-project.livekit.cloud
LIVEKIT_API_KEY=your-livekit-api-key
LIVEKIT_API_SECRET=your-livekit-api-secret
VITE_API_URL=http://localhost:8000
CORS_ORIGINS=http://localhost:5173,http://localhost
```

### Generate a JWT secret

```powershell
python -c "import secrets; print(secrets.token_urlsafe(48))"
```

Copy the generated value into `JWT_SECRET`. Never commit `.env`.

### Create LiveKit credentials

1. Create or open a LiveKit Cloud project.
2. Open the project API keys page.
3. Create an API key and API secret.
4. Copy the project's WebSocket URL, such as `wss://project-name.livekit.cloud`.
5. Put them in `.env`:
   - `LIVEKIT_URL`
   - `LIVEKIT_API_KEY`
   - `LIVEKIT_API_SECRET`

LiveKit credentials are read by the FastAPI backend. Restart the backend after changing them.

## 3. Run locally without Docker

Run the backend and frontend in separate PowerShell terminals.

### Terminal 1: Backend

```powershell
cd C:\Users\91983\Desktop\AppDevelopment\backend
uv sync
uv run uvicorn main:app --reload --host 127.0.0.1 --port 8000
```

The backend will create `backend/data/app.db` automatically.

Check the API:

- Application health: <http://127.0.0.1:8000/health>
- Swagger API documentation: <http://127.0.0.1:8000/docs>
- OpenAPI JSON: <http://127.0.0.1:8000/openapi.json>

The backend must remain running during use.

### Terminal 2: Frontend

```powershell
cd C:\Users\91983\Desktop\AppDevelopment\frontend
npm install
npm run dev
```

Open <http://localhost:5173>. If Vite chooses another port, use the URL printed by Vite.

If the displayed frontend port is not `5173`, update `CORS_ORIGINS` in `.env` and restart the backend.

## 4. Create an MVP test consultation

1. Open <http://localhost:5173>.
2. Click **Create account**.
3. Register a doctor with a distinct email address.
4. Sign out, then register a patient.
5. Sign out and sign back in as the doctor.
6. Select the patient and enter an appointment date/time.
7. Click **Create**.
8. Open a second private browser session or browser profile.
9. Sign in as the patient.
10. Open the appointment and click **Join call**.
11. Allow camera and microphone permissions.
12. Sign in as the doctor in the first browser session and join the same appointment.

Use the **Mute**, **Turn camera off**, and **Leave call** controls to test audio-only and video call behavior.

## 5. Run locally with Docker

Docker requires the root `.env` file.

From the repository root:

```powershell
Copy-Item .env.example .env
# Edit .env and set real JWT and LiveKit values.

docker compose up --build
```

Open:

- Frontend: <http://localhost:5173>
- Backend: <http://localhost:8000>
- API documentation: <http://localhost:8000/docs>

Docker Compose creates a `backend-data` volume. SQLite remains in that volume instead of being recreated when containers restart.

Useful commands:

```powershell
# Start in the background
docker compose up --build -d

# View all service status
docker compose ps

# Follow logs
docker compose logs -f

# Follow only backend logs
docker compose logs -f backend

# Stop containers while keeping data
docker compose down

# Stop containers and delete the SQLite Docker volume
docker compose down -v
```

Do not use `docker compose down -v` if the SQLite data must be kept.

## 6. Build and run individual containers

### Build backend

```powershell
cd C:\Users\91983\Desktop\AppDevelopment
docker build -t consultation-backend ./backend
```

Run it:

```powershell
docker run --rm --name consultation-backend `
  --env-file .env `
  -e DATA_DIR=/app/data `
  -v consultation-data:/app/data `
  -p 8000:8000 `
  consultation-backend
```

### Build frontend

For local container use:

```powershell
docker build `
  --build-arg VITE_API_URL=http://localhost:8000 `
  -t consultation-frontend ./frontend
```

Run it:

```powershell
docker run --rm --name consultation-frontend -p 5173:80 consultation-frontend
```

The frontend's API URL is compiled into the JavaScript during the Docker build. Rebuild the frontend whenever `VITE_API_URL` changes.

## 7. Deploy on a Linux VPS

The following is a small-MVP deployment outline. A VPS with two CPU cores and at least 4 GB RAM is a practical starting point.

### Server prerequisites

- Ubuntu or similar Linux distribution
- Docker Engine
- Docker Compose plugin
- A domain or subdomain for the application
- DNS `A` or `AAAA` records pointing to the server
- Ports 80 and 443 open
- Port 8000 can remain private and should not be publicly exposed

Install Docker using the distribution's supported Docker installation instructions, then verify:

```bash
docker --version
docker compose version
```

### Prepare deployment files

Upload this repository to the server, for example:

```bash
cd /opt
sudo git clone https://your-repository-url.git consultation-app
cd consultation-app
cp .env.example .env
```

Edit `.env`:

```dotenv
JWT_SECRET=replace-with-a-long-random-production-secret
LIVEKIT_URL=wss://your-project.livekit.cloud
LIVEKIT_API_KEY=your-livekit-api-key
LIVEKIT_API_SECRET=your-livekit-api-secret
VITE_API_URL=https://api.consultation.example.com
CORS_ORIGINS=https://consultation.example.com
```

Use these example domains with your actual domains:

- `consultation.example.com`: frontend
- `api.consultation.example.com`: FastAPI backend

Protect the environment file:

```bash
chmod 600 .env
```

### Update Compose for production exposure

For a small deployment, run Nginx or Caddy outside the Compose services as a TLS reverse proxy.

Keep the backend published on loopback instead of every network interface:

```yaml
ports:
  - "127.0.0.1:8000:8000"
```

Keep the frontend published on loopback:

```yaml
ports:
  - "127.0.0.1:5173:80"
```

### Example Caddy configuration

Install Caddy on the VPS, then create `/etc/caddy/Caddyfile`:

```caddy
consultation.example.com {
    reverse_proxy 127.0.0.1:5173
}

api.consultation.example.com {
    reverse_proxy 127.0.0.1:8000
}
```

Reload Caddy:

```bash
sudo systemctl reload caddy
```

Caddy obtains and renews TLS certificates automatically. The frontend must use `https://api.consultation.example.com` as `VITE_API_URL`.

### Example Nginx configuration

For Nginx plus Certbot:

```nginx
server {
    listen 80;
    server_name consultation.example.com;

    location / {
        proxy_pass http://127.0.0.1:5173;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}

server {
    listen 80;
    server_name api.consultation.example.com;

    location / {
        proxy_pass http://127.0.0.1:8000;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

Use Certbot to add HTTPS:

```bash
sudo certbot --nginx -d consultation.example.com -d api.consultation.example.com
```

### Start the deployed application

```bash
docker compose pull
docker compose up --build -d
docker compose ps
docker compose logs --tail=100 backend
```

Open both HTTPS domains and verify:

- `https://consultation.example.com`
- `https://api.consultation.example.com/health`
- `https://api.consultation.example.com/docs`

## 8. Production environment settings

Minimum production settings:

```dotenv
JWT_SECRET=<long-random-secret>
LIVEKIT_URL=wss://project.livekit.cloud
LIVEKIT_API_KEY=<LiveKit key>
LIVEKIT_API_SECRET=<LiveKit secret>
VITE_API_URL=https://api.consultation.example.com
CORS_ORIGINS=https://consultation.example.com
```

Use different JWT and LiveKit secrets for development and production.

## 9. Database backup

SQLite is suitable for the MVP, but its Docker volume needs routine backup.

Create a backup:

```bash
mkdir -p /opt/consultation-backups
docker run --rm `
  -v consultation-app_backend-data:/data `
  -v /opt/consultation-backups:/backup `
  alpine sh -c "cp /data/app.db /backup/app-$(date +%F-%H%M%S).db"
```

Restore only after stopping the backend:

```bash
docker compose stop backend
docker run --rm `
  -v consultation-app_backend-data:/data `
  -v /opt/consultation-backups:/backup `
  alpine sh -c "cp /backup/app-YOUR-BACKUP.db /data/app.db"
docker compose start backend
```

Test restores periodically and store encrypted copies outside the server.

## 10. Update deployment

```bash
cd /opt/consultation-app
git pull
docker compose up --build -d
docker compose ps
docker compose logs --tail=100
```

Rebuild the frontend whenever `VITE_API_URL` changes:

```bash
docker compose build --no-cache frontend
docker compose up -d frontend
```

## 11. Tests and validation

Run backend tests:

```powershell
cd C:\Users\91983\Desktop\AppDevelopment\backend
uv run pytest
```

Build frontend production assets:

```powershell
cd C:\Users\91983\Desktop\AppDevelopment\frontend
npm run build
```

Validate containers:

```powershell
cd C:\Users\91983\Desktop\AppDevelopment
docker compose config
docker compose build
docker compose up --build
```

## 12. Troubleshooting

### Camera or microphone does not appear

- Allow browser media permissions.
- Open the app through localhost or HTTPS.
- Verify a physical or virtual camera/microphone is connected.
- Test in another browser.

### `LIVEKIT_URL is not configured`

Set `LIVEKIT_URL`, `LIVEKIT_API_KEY`, and `LIVEKIT_API_SECRET` in `.env`, then restart FastAPI.

### CORS or blocked API request

- Check `VITE_API_URL`.
- Add the exact frontend origin to `CORS_ORIGINS`.
- Restart the backend after editing `.env`.
- Include protocol and port, for example `https://consultation.example.com`.

### Docker cannot find `.env`

Create it from the repository root:

```powershell
Copy-Item .env.example .env
```

### SQLite data was lost

Do not use `docker compose down -v`. Use a named volume and create backups as described above.

### Vite is on a different local port

Update `.env`:

```dotenv
CORS_ORIGINS=http://localhost:5173,http://localhost:5174
```

Then restart FastAPI.

### LiveKit participants cannot hear or see each other

- Verify that both users join the same room.
- Verify that LiveKit keys match.
- Verify `LIVEKIT_URL` begins with `wss://`.
- Use HTTPS on public deployments.
- Check firewall and network restrictions.
- Inspect the browser console and `docker compose logs backend`.

## 13. MVP scaling notes

SQLite is appropriate for initial testing and a low-volume MVP. Move to PostgreSQL before supporting high concurrent write traffic or multiple application instances.

The MVP also does not provide:

- Multi-server session synchronization
- Production audit logging
- Recording or transcription
- Consent workflows
- Appointment payments
- Clinical integration
- HIPAA/medical compliance certification
- A production secret manager

Add these only after determining actual clinical, legal, and deployment requirements.
