# Reelo Design System (`DESIGN.md`)

Reelo shares one cohesive **Operate-mode** utility design language across three surfaces:
1. **Web App (`frontend/`)** — Responsive converter (`/`), dedicated downloads page (`/downloads`), and PWA
2. **Desktop App (`desktop/`)** — Tauri 2 + React two-column local conversion studio (Windows & macOS)
3. **Browser Extension (`extension/`)** — 390 px compact Manifest V3 popup & on-page action pill

---

## 1. Visual Direction & Principles

- **Utility-first clarity**: Every screen prioritizes the core workflow—*paste or detect URL -> pick format & quality -> optionally trim -> download*—without marketing fluff or decorative clutter.
- **Calm technical precision**: Deep slate surfaces keep thumbnails and progress states legible; crisp `1px` hairline borders separate panels instead of heavy drop shadows.
- **Cross-surface parity**: Format names, colors, dark/light theme support, and trim terminology match identically across Web, Desktop, and Extension.

---

## 2. Color Tokens

Reelo uses two aligned theme palettes:
- **Website (`frontend/`)**: Deep slate (`#0f172a` / `#1e293b`) + Indigo (`#6366f1`)
- **Desktop App (`desktop/`) & Browser Extension (`extension/`)**: Neutral Swiss dark/light (`#171717` / `#0a0a0a` dark, `#f8fafc` / `#ffffff` light) + Collegiate Blue (`#2563eb` / `#1d4ed8`)

### Website (`frontend/`)

| Token | Dark | Light (`[data-theme="light"]`) | Usage |
|---|---|---|---|
| `--bg-body` | `#0f172a` | `#f1f5f9` | Page canvas |
| `--bg-card` | `#1e293b` | `#ffffff` | Cards, panels, top-nav pills |
| `--bg-input` | `#334155` | `#e2e8f0` | Inputs and nested tracks |
| `--text-main` | `#f8fafc` | `#1e293b` | Primary headings and labels |
| `--text-muted` | `#94a3b8` | `#64748b` | Helper copy and metadata |
| `--border` | `rgba(255, 255, 255, 0.1)` | `rgba(15, 23, 42, 0.12)` | `1px` panel and control borders |
| `--primary` / hover | `#6366f1` / `#4f46e5` | `#6366f1` / `#4f46e5` | Primary CTA and progress fill |

### Desktop App (`desktop/`) & Extension (`extension/`)

| Token | Dark | Light (`[data-theme="light"]`) | Usage |
|---|---|---|---|
| `--bg-body` | `#171717` | `#f8fafc` | App/popup canvas |
| `--bg-panel` / `--card` | `#171717` | `#ffffff` | Panels, modals, popup cards |
| `--bg-input` / `--input` | `#0a0a0a` | `#f1f5f9` | Recessed inputs, job rows, tracks |
| `--bg-subtle` / `--subtle` | `#262626` | `#e2e8f0` | Neutral pills and progress tracks |
| `--text-main` / `--text` | `#ffffff` | `#0f172a` | Primary headings and body text |
| `--text-muted` / `--muted` | `#a3a3a3` | `#64748b` | Helper copy, timestamps, paths |
| `--border` | `#262626` | `#e2e8f0` | `1px` hairline borders |
| `--primary` / hover | `#2563eb` / `#1d4ed8` | `#2563eb` / `#1d4ed8` | Primary CTA, active tabs, progress |
| `--ok` / `--warn` / `--danger` | `#10b981` / `#f59e0b` / `#e11d48` | `#10b981` / `#f59e0b` / `#e11d48` | Status and destructive actions |

---

## 3. Typography

- **UI Sans**: `"Inter", "Segoe UI", system-ui, -apple-system, sans-serif`
- **Monospace**: `ui-monospace, "Cascadia Code", Consolas, monospace` — strictly reserved for file paths, ports, versions, download speed/ETA, and timestamps (`MM:SS`).
- **Scale & Hierarchy**:
  - Top bar / App title: `1rem` (`700`)
  - Section headers: `0.95–1rem` (`600–700`)
  - Field section labels: `0.72–0.78rem` (`600`, uppercase, `0.03–0.04em` tracking, muted)
  - Controls & body: `0.85–0.9rem` (`400–600`)
  - Compact badges / sub-labels: `0.68–0.76rem`

---

## 4. Layout Geometry by Surface

### Web App (`frontend/`)
- Shared `860px` container with in-container `.top-nav` (Reelo logo pill on left; `Downloads` + theme toggle on right) and anchored `.footer`.
- **Converter (`/` / `index.html`)**: Centered `.main-stage` (`680px` converter card) with stacked workflow (`Input -> Preview -> Progress -> Download / Error`). On mobile (`<= 640px`), the 3-way Type selector stays 3 columns while Quality options wrap into 2 columns.
- **Downloads (`/downloads` / `downloads.html`)**: Full-width featured **Reelo Desktop** panel (Windows `.exe`/`.msi` + macOS `.dmg`) above a 2-column row for **Browser Extension (`.zip`)** and **Web App (PWA)** (`Linux · iOS · Android`).

### Desktop App (`desktop/`)
- **Top Bar**: Brand mark (`36x36` rounded square `#6366f1`), version pill, engine readiness pill (`Engine Ready` / `Tools Missing`), Extension Bridge indicator (`:47654`), theme toggle, and Settings trigger.
- **Contextual Banners** (only shown when actionable):
  - Update banner (auto-update progress when enabled, or `"New update available"` with manual action when auto-update is disabled).
  - Missing tools banner (one-click `yt-dlp` / `FFmpeg` installer).
- **2-Column Full-Viewport Workspace** (`100vh` shell on `>= 901px` with `clamp(390px, 42%, 510px)` + `minmax(0, 1fr)` and `align-items: stretch`, collapsing to a scrollable 1-column stack below `900px`; window `minWidth: 520`):
  - **Left Panel (Conversion Studio)**: Panel header (`yt-dlp + ffmpeg`), Source URL input + Paste, 3-way Type segmented control (`MP3 Audio`, `MP4 Video`, `Image`), Target Quality grid + `Trim` toggle chip, collapsible Trim Range panel, full-width primary CTA (`Download to PC`), and bottom-anchored metadata preview / output preset summary card.
  - **Right Panel (Local Downloads Queue)**: Header with live count pill, Folder & Clear actions, and full-height scrollable `.jobs-list` with format/source badges (`Extension` badge for bridge jobs), `4px` progress bar, speed/ETA, Cancel, Open, and Show in Folder.

### Browser Extension (`extension/`)
- Compact `390px` popup width (`12px` outer padding), header with `R` badge, version pill, Desktop App connection status, and SVG theme/settings triggers.
- **Route Switcher Card**: Segmented 4-button pill bar (`Auto | Desktop | Browser | Server`) with a live 1-line explanation of which route will execute.
- **Format & Trim Card**: 3-way Type selector (`Audio | Video | Image`), Format dropdown + inline `Trim` pill toggle on the same row, and collapsible Start/End timestamp inputs.
- **On-Page Floating Pill (`content.js`)**: Fixed bottom-right `#6366f1` pill (`999px` radius) shown only on active media views (YouTube watch/shorts/live, Instagram posts/reels/tv, Pinterest pins) and toggleable in Settings.

---

## 5. Interactive & State Conventions

- **Format Consistency**:
  - Audio (`mp3-48`, `mp3-64`, `mp3-128`, `mp3-240`, `mp3-320`)
  - Video (`mp4-360`, `mp4-720`, `mp4-1080`, `mp4-1440`, `mp4-2160`)
  - Image (`image-png`, `image-jpg`, `image-jpeg`)
- **Trim Range**: Disabled/hidden when `Image` mode is active. Dual-handle slider + `MM:SS` inputs stay synchronized and validate `0 <= start < end <= duration`.
- **Update UX Rule**:
  - When auto-update is allowed by the user, updates proceed automatically (Tauri updater or extension reload/download).
  - When auto-update is disabled (or unsigned/unpacked), surface a clear `"New update available"` banner without forcing disruption.
