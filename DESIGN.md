# Reelo Design System (`DESIGN.md`)

Reelo shares one cohesive **Operate-mode** utility design language across three surfaces:
1. **Web App (`frontend/`)** — Responsive single-column converter & PWA
2. **Windows Desktop App (`desktop/`)** — Tauri 2 + React two-column local conversion studio
3. **Browser Extension (`extension/`)** — 390 px compact Manifest V3 popup & on-page action pill

---

## 1. Visual Direction & Principles

- **Utility-first clarity**: Every screen prioritizes the core workflow—*paste or detect URL -> pick format & quality -> optionally trim -> download*—without marketing fluff or decorative clutter.
- **Calm technical precision**: Deep slate surfaces keep thumbnails and progress states legible; crisp `1px` hairline borders separate panels instead of heavy drop shadows.
- **Cross-surface parity**: Format names, colors, dark/light theme support, and trim terminology match identically across Web, Desktop, and Extension.

---

## 2. Color Tokens

### Dark Theme (Default)

| Token | Value | Usage |
|---|---|---|
| `--bg-body` | `#0f172a` | App/page canvas |
| `--bg-panel` / `--bg-card` | `#1e293b` | Primary cards, panels, header, modals |
| `--bg-input` | `#0f172a` / `#334155` | Form inputs, job rows, preview cards |
| `--bg-subtle` | `#334155` | Inactive tracks, secondary pills |
| `--text-main` | `#f8fafc` | Primary headings, body text, active labels |
| `--text-muted` | `#94a3b8` | Helper copy, timestamps, secondary metadata |
| `--border` | `rgba(255, 255, 255, 0.10–0.12)` | `1px` panel and control borders |
| `--primary` | `#6366f1` | Primary CTA, active tab indicator, progress fill |
| `--primary-hover` | `#4f46e5` | Hover state for primary buttons |
| `--ok` | `#10b981` | Engine ready, completed jobs, saved paths |
| `--warn` | `#f59e0b` | Missing tools alert, non-blocking warnings |
| `--danger` | `#ef4444` | Failed downloads, invalid trim inputs |

### Light Theme (`[data-theme="light"]`)

| Token | Value | Usage |
|---|---|---|
| `--bg-body` | `#f1f5f9` | App/page canvas |
| `--bg-panel` / `--bg-card` | `#ffffff` | Primary cards and panels |
| `--bg-input` | `#f8fafc` / `#e2e8f0` | Inputs and nested rows |
| `--bg-subtle` | `#e2e8f0` | Progress tracks, neutral pills |
| `--text-main` | `#0f172a` / `#1e293b` | Primary text |
| `--text-muted` | `#64748b` | Secondary labels |
| `--border` | `rgba(15, 23, 42, 0.12–0.14)` | Crisp light-surface borders |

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
- Centered single-column container (`max-width: 640px`), radial ambient gradient background, top-right theme toggle, stacked workflow sections (`Input -> Preview -> Progress -> Download / Error`).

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
