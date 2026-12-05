# Reelo

Media downloader and converter for YouTube, YouTube Music, Instagram, and Pinterest. Supports MP3 (48–320 kbps), MP4 (360p–4K), images (PNG/JPG/JPEG), and start/end trimming across a web app, a native Windows/macOS desktop app, and a browser extension.

![Version](https://img.shields.io/badge/version-1.1.3-blue)
![License](https://img.shields.io/badge/license-MIT-green)

---

## Surfaces

| Surface | Path | Notes |
|---|---|---|
| Web App & PWA | `frontend/` | Converter UI (`/`), dedicated downloads page (`/downloads`), Dark/Light theme |
| Backend API | `backend/` | FastAPI + `yt-dlp` + `ffmpeg` with periodic file cleanup |
| Desktop App | `desktop/` | Tauri 2 + React + Rust app for Windows (`.exe`, `.msi`) and macOS (`.dmg`, `.app`) |
| Browser Extension | `extension/` | Chrome/Edge MV3 extension with Auto / Desktop / Browser / Server routing |

Prebuilt installers and the extension package are published on [GitHub Releases](https://github.com/MTCodes01/Reelo/releases).

---

## Repository Structure

```text
Reelo/
├── backend/              # FastAPI server (yt-dlp + ffmpeg + cleanup)
├── frontend/             # Web UI, /downloads page, and PWA assets
├── desktop/              # Windows & macOS Desktop App (Tauri 2 + React + Rust)
├── extension/            # Chrome/Edge Manifest V3 extension
├── deployment/           # systemd + Nginx configs for Linux hosts
├── .github/workflows/    # CI/CD release pipeline (release.yml)
├── docker-compose.yml
├── DESIGN.md             # Design tokens and component specs
├── AGENTS.md             # Contributor & coding-agent reference
└── README.md
```

---

## Web Server Setup

### Prerequisites

- Python 3.9+
- `ffmpeg`
- `yt-dlp`

### Local Development

```bash
git clone https://github.com/MTCodes01/Reelo.git
cd Reelo/backend

python -m venv venv
# Windows: venv\Scripts\activate
# macOS/Linux: source venv/bin/activate

pip install -r requirements.txt
cp .env.example .env
python main.py
```

The server runs at `http://localhost:8000` (API docs at `/docs`, downloads page at `/downloads`).

### Docker

```bash
docker compose up --build -d
```

`.dockerignore` excludes `desktop/`, `extension/`, `DESIGN.md`, `AGENTS.md`, and build artifacts so the container only packages `backend/` and `frontend/`.

### Environment Variables (`.env`)

```env
ALLOWED_ORIGINS=http://localhost:3000,http://localhost:8000
RATE_LIMIT=10/minute
DOWNLOAD_DIR=./downloads
FILE_RETENTION_HOURS=1
CLEANUP_INTERVAL_MINUTES=30
HOST=0.0.0.0
PORT=8000
MAX_WORKERS=2
FFMPEG_THREADS=2
```

---

## Desktop App (`desktop/`)

Runs `yt-dlp` and `ffmpeg` locally on Windows or macOS with no conversion server required, and runs a local HTTP bridge on `127.0.0.1:47654` for the browser extension.

### Prerequisites

- Node.js 20+ and Rust (`rustup`)
- **Windows**: Visual Studio C++ Build Tools and WebView2 (included on Windows 10/11)
- **macOS**: Xcode Command Line Tools (`xcode-select --install`)

### Development & Local Build

```bash
cd desktop
npm install
npx tauri dev
```

To create an unsigned local bundle:

```bash
npm run build
npx tauri build --config '{"bundle":{"createUpdaterArtifacts":false}}'
```

At runtime, the app checks its user bin directory (`%LOCALAPPDATA%\Reelo\bin\` on Windows, `~/Library/Application Support/Reelo/bin/` on macOS), bundled `bin/` resources, and system `PATH`. Missing `yt-dlp` or `ffmpeg` binaries can be installed from **Settings -> Local Engine Tools**.

---

## Browser Extension (`extension/`)

Manifest V3 extension for Chrome, Edge, and Brave.

### Routing Modes

- **Auto**: Uses the local Desktop App (`127.0.0.1:47654`) if running, falls back to direct in-browser download for progressive streams/images, or routes to the configured Reelo Server.
- **Desktop**: Sends the job directly to Reelo Desktop (supports all formats and trimming).
- **Browser**: Downloads direct media/image streams via `chrome.downloads`.
- **Server**: Sends the URL to your configured Reelo server.

### Load Unpacked

1. Download and unzip `reelo-extension-v<version>.zip` from [GitHub Releases](https://github.com/MTCodes01/Reelo/releases) (or use `extension/` from this repo).
2. Open `chrome://extensions` (or `edge://extensions`) and enable **Developer mode**.
3. Click **Load unpacked** and select the folder.

---

## API Reference

| Endpoint | Method | Description |
|---|---|---|
| `/api/info?url=...` | `GET` | Fetch media title, channel, duration, and thumbnail |
| `/api/convert` | `POST` | Queue a conversion job (`url`, `format`, optional `start_time`/`end_time`) |
| `/api/status/{job_id}` | `GET` | Job status, progress percentage, speed/ETA, and timing metrics |
| `/api/download/{job_id}` | `GET` | Download completed output file |
| `/downloads` | `GET` | Dedicated downloads page for Desktop, Extension, and Web App (PWA) |
| `/health` | `GET` | Health check |

---

## Releasing (GitHub Actions)

`.github/workflows/release.yml` builds Windows installers (`.exe`, `.msi`), macOS bundles (`.dmg`, `.app.tar.gz`), and `reelo-extension-v<version>.zip`, then publishes them to GitHub Releases.

### Signing Keys (Optional, for Silent Desktop Auto-Updates)

```powershell
cd desktop
npx tauri signer generate -w "$env:USERPROFILE\.tauri\reelo.key"
```

Add the following **GitHub Repository Secrets**:
- `TAURI_UPDATER_PUBKEY`: Public key string
- `TAURI_SIGNING_PRIVATE_KEY`: Contents of `reelo.key`
- `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`: Key password (if set)

### Trigger a Release

```bash
git checkout main
git pull origin main
git tag -a v1.2.0 -m "Reelo v1.2.0"
git push origin v1.2.0
```

You can also run **Actions -> Release Desktop & Extension -> Run workflow** manually with a tag name.
