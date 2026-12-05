# AGENTS.md — Reelo Repository Guide

This file gives coding agents and contributors an accurate map of the Reelo repository, build/test commands, architectural invariants, and release boundaries.

---

## 1. Repository Layout

```text
Reelo/
├── backend/              # FastAPI web server (yt-dlp + FFmpeg + cleanup service)
│   ├── app/
│   │   ├── converter.py  # Core yt-dlp extraction, SABR client config, trimming, FFmpeg
│   │   ├── models.py     # FormatType enum & Pydantic schemas
│   │   ├── routes.py     # /api/info, /api/convert, /api/status/{id}, /api/download/{id}
│   │   └── cleanup.py    # Periodic deletion of expired files & stale job records
│   ├── main.py           # FastAPI entry point + static frontend mount + /health
│   ├── Dockerfile        # Server container build (only copies backend/ and frontend/)
│   └── requirements.txt
├── frontend/             # Web UI + /downloads page + PWA (index.html, downloads.html, static/, manifest.json)
├── desktop/              # Windows & macOS Desktop App (Tauri 2 + React + TypeScript + Rust)
│   ├── src/              # React UI (App.tsx, TrimPanel.tsx, SettingsModal.tsx, styles.css)
│   └── src-tauri/        # Rust core (converter.rs, bridge.rs, tools.rs, updater.rs, settings.rs)
├── extension/            # Hybrid Chrome/Edge Manifest V3 Browser Extension
│   ├── manifest.json
│   ├── background.js     # Desktop bridge health check, GitHub/CRX update checks, downloads
│   ├── content.js        # Media stream detection + optional floating button on supported sites
│   ├── popup.*           # Extension UI (Auto / Desktop / Browser / Server routing)
│   └── updates.xml       # Self-hosted CRX update manifest template
├── deployment/           # Nginx + systemd configs for bare-metal Linux deployment
├── .github/workflows/    # CI/CD including release.yml (Windows + macOS desktop & extension releases)
├── .dockerignore         # Explicitly excludes desktop/, extension/, docs/, DESIGN.md, AGENTS.md
├── docker-compose.yml
├── DESIGN.md             # Cross-surface visual design system
└── README.md             # Setup, deployment, and GitHub release instructions
```

---

## 2. Branch & Deployment Rules

- **Primary branch**: `main`.
- **Feature workflow**: Create topic branches from `main` (e.g., `feature/<name>`, `fix/<name>`), commit, verify tests/builds, and merge back to `main`.
- **Docker boundary**: The Docker image (`backend/Dockerfile` + `docker-compose.yml`) is **only** for the backend API and web frontend. Keep `desktop/`, `extension/`, `node_modules/`, `target/`, `DESIGN.md`, `AGENTS.md`, and `docs/` listed in `.dockerignore` so Docker builds stay small and unaffected.

---

## 3. Component Invariants & Gotchas

### Backend (`backend/`)
- **YouTube SABR & JS challenge fix** (`backend/app/converter.py`):
  - Keep `_YOUTUBE_EXTRACTOR_ARGS` structured as a proper dict (`{'youtube': {'player_client': ['tv_samsung', 'visionos', 'web_safari', 'web', 'mweb', 'android', 'ios']}}`) rather than a raw string list, and keep `remote_components: ['ejs:github']`.
  - Keep `yt-dlp>=2026.10.26` in `backend/requirements.txt` and `nodejs` in `backend/Dockerfile`.
- **Bounded resources**: Conversions run inside `_executor` (`ThreadPoolExecutor`, `MAX_WORKERS` env) with `FFMPEG_THREADS` applied to FFmpeg postprocessors.
- **Instagram**: `_instagram_overrides()` strips YouTube-only options and applies Chrome UA + `Referer` + optional `INSTAGRAM_COOKIES_FILE`.

### Desktop App (`desktop/`)
- **Tauri 2 + Rust**:
  - Always apply `CREATE_NO_WINDOW` (`0x08000000`) via `tools::apply_no_window_std` / `apply_no_window_tokio` when spawning `yt-dlp`, `ffmpeg`, or `ffprobe` on Windows.
  - Check `yt_dlp_supports_flag()` before passing newer flags (`--remote-components`, `--js-runtimes`) so an older `yt-dlp.exe` on a user's `PATH` never fails with `no such option`.
  - Binary resolution order in `tools.rs`: user data `Reelo/bin/` (`%LOCALAPPDATA%\Reelo\bin\` on Windows, `~/Library/Application Support/Reelo/bin/` on macOS) -> Tauri `resource_dir/bin/` -> `<exe_dir>/bin/` -> `~/.deno/bin/` -> system `PATH`.
  - Final output files are downloaded inside `{download_dir}/.reelo-tmp/{job_id}/` and then moved/renamed to `{download_dir}/{sanitized_title}.{ext}` to prevent FFmpeg special-character path issues.
  - **Local Downloads Sync & Delete**: `prune_missing_jobs` removes completed jobs whose `file_path` no longer exists on disk on startup and during `get_jobs_cmd` polling; `delete_job_cmd` deletes an individual file from disk and removes its record.
- **Local Extension Bridge** (`desktop/src-tauri/src/bridge.rs`):
  - Axum HTTP server bound to `127.0.0.1:<extension_bridge_port>` (default `47654`) with permissive CORS.
  - Endpoints: `GET /health`, `GET /api/info`, `POST /api/convert`, `GET /api/status/{job_id}`, `GET /api/jobs`, `POST /api/open/{job_id}`.
- **Updater** (`desktop/src-tauri/src/updater.rs`):
  - Checks Tauri signed `latest.json` endpoint first, then falls back to GitHub Releases API.
  - On Windows, `install_update` passes `/D=<current_exe_dir>` via `updater_builder().installer_arg(...)` so pinned Taskbar/Start Menu shortcuts update in place.
  - If `settings.auto_update` is `true` and a signed artifact is available (`can_auto_install`), auto-installs; otherwise displays a non-intrusive `"New update available"` banner.

### Browser Extension (`extension/`)
- **Manifest V3**: No bundler required; `extension/` can be loaded directly as an unpacked extension or zipped for release.
- **Hybrid routing**:
  - `auto`: Desktop App (`http://127.0.0.1:47654`) if running & tools ready -> In-browser direct progressive/image stream (`chrome.downloads.download`) -> Remote Reelo Server (`serverUrl`).
  - Users can also force `desktop`, `browser`, or `server` in the popup, and paste any supported link manually.
- **Updates**:
  - `chrome.runtime.onUpdateAvailable` reloads automatically if `autoUpdate` is enabled, or shows a `NEW` badge when disabled.
  - Periodic GitHub Releases check (`chrome.alarms`, every 6 hours) notifies sideloaded users and optionally auto-downloads the new extension release ZIP once per version if `autoUpdate` is enabled.

---

## 4. Verification Commands

### Backend
```powershell
d:\Github\Reelo\backend\venv\Scripts\python.exe -c "import sys; sys.path.insert(0, 'd:/Github/Reelo/backend'); from main import app; print(app.title)"
```

### Desktop App
```powershell
cd d:\Github\Reelo\desktop
npm run build
cd src-tauri
cargo test
```
Full release binary check (without installer bundling):
```powershell
cd d:\Github\Reelo\desktop
npx tauri build --no-bundle
```

### Browser Extension
```powershell
node --check d:\Github\Reelo\extension\background.js
node --check d:\Github\Reelo\extension\content.js
node --check d:\Github\Reelo\extension\popup.js
node -e "JSON.parse(require('fs').readFileSync('d:/Github/Reelo/extension/manifest.json', 'utf8'))"
```
