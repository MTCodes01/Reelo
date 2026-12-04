import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { openUrl } from "@tauri-apps/plugin-opener";
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardPaste,
  Download,
  ExternalLink,
  FileAudio,
  FileImage,
  FileVideo,
  FolderOpen,
  Link2,
  Moon,
  Play,
  RefreshCw,
  Scissors,
  Settings,
  SlidersHorizontal,
  Sparkles,
  Sun,
  Trash2,
  X,
  XCircle,
} from "lucide-react";
import { SettingsModal } from "./components/SettingsModal";
import { TrimPanel } from "./components/TrimPanel";
import {
  AppSettings,
  FormatType,
  JobStatus,
  MediaMode,
  ToolStatus,
  UpdateInfo,
  VideoInfo,
} from "./types";
import {
  formatBytes,
  formatDuration,
  isValidSupportedUrl,
  normalizeSupportedUrl,
} from "./utils";

const AUDIO_FORMATS: { id: FormatType; label: string; sub: string }[] = [
  { id: "mp3-48", label: "48 kbps", sub: "MP3" },
  { id: "mp3-64", label: "64 kbps", sub: "MP3" },
  { id: "mp3-128", label: "128 kbps", sub: "MP3" },
  { id: "mp3-240", label: "240 kbps", sub: "MP3" },
  { id: "mp3-320", label: "320 kbps", sub: "MP3" },
];

const VIDEO_FORMATS: { id: FormatType; label: string; sub: string }[] = [
  { id: "mp4-360", label: "360p", sub: "MP4" },
  { id: "mp4-720", label: "720p", sub: "HD" },
  { id: "mp4-1080", label: "1080p", sub: "FHD" },
  { id: "mp4-1440", label: "1440p", sub: "QHD" },
  { id: "mp4-2160", label: "2160p", sub: "4K" },
];

const IMAGE_FORMATS: { id: FormatType; label: string; sub: string }[] = [
  { id: "image-png", label: "PNG", sub: "Lossless" },
  { id: "image-jpg", label: "JPG", sub: "Compact" },
  { id: "image-jpeg", label: "JPEG", sub: "Compact" },
];

export function App() {
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [tools, setTools] = useState<ToolStatus | null>(null);
  const [jobs, setJobs] = useState<JobStatus[]>([]);
  const [updateInfo, setUpdateInfo] = useState<UpdateInfo | null>(null);
  const [dismissedUpdate, setDismissedUpdate] = useState(false);

  const [urlInput, setUrlInput] = useState("");
  const [mode, setMode] = useState<MediaMode>("audio");
  const [selectedFormat, setSelectedFormat] = useState<FormatType>("mp3-128");

  const [preview, setPreview] = useState<VideoInfo | null>(null);
  const [fetchingPreview, setFetchingPreview] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [trimOpen, setTrimOpen] = useState(false);
  const [trimEnabled, setTrimEnabled] = useState(true);
  const [trimStart, setTrimStart] = useState(0);
  const [trimEnd, setTrimEnd] = useState(0);

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [toolBusy, setToolBusy] = useState<string | null>(null);
  const [toolNotice, setToolNotice] = useState<string | null>(null);
  const [updateBusy, setUpdateBusy] = useState(false);
  const [autoUpdatingMsg, setAutoUpdatingMsg] = useState<string | null>(null);

  const lastFetchedUrl = useRef<string>("");

  const applyTheme = useCallback((theme: "dark" | "light") => {
    document.documentElement.dataset.theme = theme;
  }, []);

  const loadMetadata = useCallback(async (rawUrl: string) => {
    const clean = normalizeSupportedUrl(rawUrl);
    if (!isValidSupportedUrl(clean) || lastFetchedUrl.current === clean) return;
    lastFetchedUrl.current = clean;
    setFetchingPreview(true);
    setFormError(null);
    try {
      const info = await invoke<VideoInfo>("fetch_info_cmd", { url: clean });
      setPreview(info);
      const dur = Math.max(0, Math.round(info.duration || 0));
      setTrimStart(0);
      setTrimEnd(dur);
    } catch (err) {
      setFormError(String(err));
      lastFetchedUrl.current = "";
    } finally {
      setFetchingPreview(false);
    }
  }, []);

  useEffect(() => {
    let mounted = true;
    (async () => {
      const [s, t, j] = await Promise.all([
        invoke<AppSettings>("get_settings"),
        invoke<ToolStatus>("get_tools_status"),
        invoke<JobStatus[]>("get_jobs_cmd"),
      ]);
      if (!mounted) return;
      setSettings(s);
      applyTheme(s.theme === "light" ? "light" : "dark");
      setTools(t);
      setJobs(j);

      try {
        const upd = await invoke<UpdateInfo>("check_app_updates_cmd");
        if (!mounted) return;
        setUpdateInfo(upd);
        if (upd.update_available && s.auto_update && upd.can_auto_install) {
          setAutoUpdatingMsg(`Installing update v${upd.latest_version} in background...`);
          setUpdateBusy(true);
          try {
            await invoke("install_app_update_cmd");
          } catch (err) {
            setAutoUpdatingMsg(null);
            setFormError(`Auto-update failed: ${String(err)}`);
          } finally {
            setUpdateBusy(false);
          }
        }
      } catch {
        // Offline or rate-limited GitHub check; fail quietly
      }
    })();

    const unlistenJob = listen<JobStatus>("job-updated", (event) => {
      const next = event.payload;
      setJobs((prev) => {
        const idx = prev.findIndex((item) => item.job_id === next.job_id);
        if (idx === -1) return [next, ...prev];
        const copy = [...prev];
        copy[idx] = next;
        return copy;
      });
    });

    const unlistenTools = listen<string>("tools-progress", (event) => {
      setToolNotice(event.payload);
    });

    const syncJobs = async () => {
      try {
        const latest = await invoke<JobStatus[]>("get_jobs_cmd");
        if (mounted) setJobs(latest);
      } catch {
        // Ignore transient sync error
      }
    };

    const handleFocusOrVisible = () => {
      if (document.visibilityState === "visible") {
        void syncJobs();
      }
    };

    window.addEventListener("focus", handleFocusOrVisible);
    document.addEventListener("visibilitychange", handleFocusOrVisible);
    const syncTimer = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        void syncJobs();
      }
    }, 3000);

    return () => {
      mounted = false;
      window.removeEventListener("focus", handleFocusOrVisible);
      document.removeEventListener("visibilitychange", handleFocusOrVisible);
      window.clearInterval(syncTimer);
      unlistenJob.then((fn) => fn());
      unlistenTools.then((fn) => fn());
    };
  }, [applyTheme]);

  useEffect(() => {
    const trimmed = urlInput.trim();
    if (!trimmed || !isValidSupportedUrl(trimmed)) return;
    const timer = setTimeout(() => {
      loadMetadata(trimmed);
    }, 550);
    return () => clearTimeout(timer);
  }, [urlInput, loadMetadata]);

  const handleSaveSettings = async (next: AppSettings) => {
    const saved = await invoke<AppSettings>("update_settings", { newSettings: next });
    setSettings(saved);
    applyTheme(saved.theme === "light" ? "light" : "dark");
  };

  const handleToggleTheme = async () => {
    if (!settings) return;
    const nextTheme = settings.theme === "light" ? "dark" : "light";
    await handleSaveSettings({ ...settings, theme: nextTheme });
  };

  const handleModeChange = (nextMode: MediaMode) => {
    setMode(nextMode);
    if (nextMode === "audio") setSelectedFormat("mp3-128");
    else if (nextMode === "video") setSelectedFormat("mp4-1080");
    else {
      setSelectedFormat("image-png");
      setTrimOpen(false);
    }
  };

  const handlePaste = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text) {
        setUrlInput(text);
        if (isValidSupportedUrl(text)) {
          await loadMetadata(text);
        }
      }
    } catch {
      setFormError("Clipboard read permission denied. Paste manually with Ctrl+V.");
    }
  };

  const handleDownload = async () => {
    const trimmed = urlInput.trim();
    if (!trimmed) {
      setFormError("Paste a YouTube, Instagram, or Pinterest link to download.");
      return;
    }
    if (!isValidSupportedUrl(trimmed)) {
      setFormError("Unsupported URL. Supported: YouTube, Shorts, YouTube Music, Instagram, Pinterest.");
      return;
    }

    const cleanUrl = normalizeSupportedUrl(trimmed);
    const dur = Math.round(preview?.duration || 0);
    const customTrim =
      mode !== "image" &&
      trimOpen &&
      trimEnabled &&
      dur > 0 &&
      (trimStart > 0 || trimEnd < dur);

    if (customTrim && trimEnd <= trimStart) {
      setFormError("Trim end time must be greater than start time.");
      return;
    }

    setFormError(null);
    try {
      const job = await invoke<JobStatus>("start_download_cmd", {
        request: {
          url: cleanUrl,
          format: selectedFormat,
          start_time: customTrim ? trimStart : null,
          end_time: customTrim ? trimEnd : null,
          source: "desktop",
        },
        prefetched: preview && lastFetchedUrl.current === cleanUrl ? preview : null,
      });
      setJobs((prev) => [job, ...prev.filter((j) => j.job_id !== job.job_id)]);
    } catch (err) {
      setFormError(String(err));
    }
  };

  const handleInstallMissingTools = async () => {
    if (!tools) return;
    try {
      if (!tools.yt_dlp_path) {
        setToolBusy("yt-dlp");
        const updated = await invoke<ToolStatus>("install_or_update_yt_dlp_cmd");
        setTools(updated);
      }
      if (!tools.ffmpeg_path) {
        setToolBusy("ffmpeg");
        const updated = await invoke<ToolStatus>("install_ffmpeg_cmd");
        setTools(updated);
      }
    } catch (err) {
      setFormError(String(err));
    } finally {
      setToolBusy(null);
      setToolNotice(null);
    }
  };

  const handleCheckUpdates = async () => {
    setUpdateBusy(true);
    setDismissedUpdate(false);
    try {
      const upd = await invoke<UpdateInfo>("check_app_updates_cmd");
      setUpdateInfo(upd);
    } finally {
      setUpdateBusy(false);
    }
  };

  const handleInstallUpdate = async () => {
    setUpdateBusy(true);
    try {
      await invoke("install_app_update_cmd");
    } catch (err) {
      setFormError(String(err));
    } finally {
      setUpdateBusy(false);
    }
  };

  const qualityList =
    mode === "audio" ? AUDIO_FORMATS : mode === "video" ? VIDEO_FORMATS : IMAGE_FORMATS;
  const activeCount = jobs.filter(
    (j) => j.status === "pending" || j.status === "processing"
  ).length;
  const completedCount = jobs.filter((j) => j.status === "completed").length;
  const selectedItem = qualityList.find((item) => item.id === selectedFormat);

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <div className="brand-mark">R</div>
          <div>
            <div className="brand-title">
              Reelo Desktop <span className="version-tag">v{updateInfo?.current_version ?? "1.1.2"}</span>
            </div>
            <div className="brand-sub">Direct local conversion on your PC — no server required</div>
          </div>
        </div>

        <div className="topbar-actions">
          <span className={`status-chip ${tools?.ready ? "ok" : "warn"}`}>
            <span className="dot" />
            {tools?.ready ? "Engine Ready" : "Tools Missing"}
          </span>
          {settings?.extension_bridge_enabled && (
            <span className="status-chip bridge" title={`Listening on 127.0.0.1:${settings.extension_bridge_port}`}>
              Extension Bridge :{settings.extension_bridge_port}
            </span>
          )}
          <button
            type="button"
            className="icon-btn"
            onClick={handleToggleTheme}
            title={settings?.theme === "light" ? "Switch to dark theme" : "Switch to light theme"}
            aria-label={settings?.theme === "light" ? "Switch to dark theme" : "Switch to light theme"}
          >
            {settings?.theme === "light" ? <Moon size={17} /> : <Sun size={17} />}
          </button>
          <button
            type="button"
            className="icon-btn"
            onClick={() => setSettingsOpen(true)}
            title="Settings & Engine Tools"
            aria-label="Settings and Engine Tools"
          >
            <Settings size={17} />
          </button>
        </div>
      </header>

      {autoUpdatingMsg && (
        <div className="banner info">
          <RefreshCw size={16} className="spin" />
          <span>{autoUpdatingMsg}</span>
        </div>
      )}

      {!autoUpdatingMsg && updateInfo?.update_available && !dismissedUpdate && (
        <div className="banner update">
          <div className="banner-left">
            <Sparkles size={16} />
            <span>
              <strong>New update available (v{updateInfo.latest_version})</strong> —{" "}
              {settings?.auto_update
                ? "Ready to install."
                : "Auto-update is off; update when ready."}
            </span>
          </div>
          <div className="banner-actions">
            <button
              type="button"
              className="primary-btn compact"
              disabled={updateBusy}
              onClick={() =>
                updateInfo.can_auto_install
                  ? handleInstallUpdate()
                  : openUrl(updateInfo.release_url)
              }
            >
              {updateInfo.can_auto_install ? "Update Now" : "Download Release"}
              <ExternalLink size={13} />
            </button>
            <button
              type="button"
              className="icon-btn"
              onClick={() => setDismissedUpdate(true)}
              aria-label="Dismiss update notice"
            >
              <X size={15} />
            </button>
          </div>
        </div>
      )}

      {tools && !tools.ready && (
        <div className="banner warn">
          <div className="banner-left">
            <AlertTriangle size={16} />
            <span>
              {toolNotice ||
                `Local tools needed (${!tools.yt_dlp_path ? "yt-dlp" : ""}${
                  !tools.yt_dlp_path && !tools.ffmpeg_path ? " + " : ""
                }${!tools.ffmpeg_path ? "FFmpeg" : ""}) to convert directly on this PC.`}
            </span>
          </div>
          <button
            type="button"
            className="primary-btn compact"
            disabled={Boolean(toolBusy)}
            onClick={handleInstallMissingTools}
          >
            {toolBusy ? `Installing ${toolBusy}...` : "Install Missing Tools"}
          </button>
        </div>
      )}

      <main className="workspace">
        <section className="panel composer">
          <div className="composer-body">
            <div className="panel-head">
              <div className="panel-title-wrap">
                <SlidersHorizontal size={16} className="panel-icon" />
                <h2>Conversion Studio</h2>
              </div>
              <span className="mono-badge">yt-dlp + ffmpeg</span>
            </div>

            <div className="field-block">
              <label className="field-label" htmlFor="desktop-url-input">
                Source URL
              </label>
              <div className="url-bar">
                <div className="url-input-wrap">
                  <Link2 size={15} className="url-icon" />
                  <input
                    id="desktop-url-input"
                    type="text"
                    value={urlInput}
                    onChange={(e) => setUrlInput(e.target.value)}
                    onKeyDown={(e) => e.key === "Enter" && handleDownload()}
                    placeholder="Paste YouTube, Instagram, or Pinterest URL..."
                    autoFocus
                  />
                </div>
                <button type="button" className="secondary-btn" onClick={handlePaste} title="Paste from clipboard">
                  <ClipboardPaste size={15} />
                  Paste
                </button>
              </div>
            </div>

            <div className="field-block">
              <div className="field-label">Format Type</div>
              <div className="segmented-3">
                <button
                  type="button"
                  className={mode === "audio" ? "seg-btn active" : "seg-btn"}
                  onClick={() => handleModeChange("audio")}
                >
                  <FileAudio size={15} />
                  <span>MP3 Audio</span>
                </button>
                <button
                  type="button"
                  className={mode === "video" ? "seg-btn active" : "seg-btn"}
                  onClick={() => handleModeChange("video")}
                >
                  <FileVideo size={15} />
                  <span>MP4 Video</span>
                </button>
                <button
                  type="button"
                  className={mode === "image" ? "seg-btn active" : "seg-btn"}
                  onClick={() => handleModeChange("image")}
                >
                  <FileImage size={15} />
                  <span>Image</span>
                </button>
              </div>
            </div>

            <div className="field-block">
              <div className="field-header">
                <div className="field-label">Target Quality</div>
                {mode !== "image" && (
                  <button
                    type="button"
                    className={`trim-toggle ${trimOpen ? "open" : ""}`}
                    onClick={() => setTrimOpen((v) => !v)}
                  >
                    <Scissors size={13} />
                    <span>Trim: {trimOpen && trimEnabled ? "On" : "Off"}</span>
                  </button>
                )}
              </div>

              <div className="quality-grid">
                {qualityList.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className={selectedFormat === item.id ? "q-btn active" : "q-btn"}
                    onClick={() => setSelectedFormat(item.id)}
                  >
                    <span className="q-main">{item.label}</span>
                    <span className="q-sub">{item.sub}</span>
                  </button>
                ))}
              </div>
            </div>

            {trimOpen && mode !== "image" && (
              <TrimPanel
                duration={Math.round(preview?.duration || 0)}
                startTime={trimStart}
                endTime={trimEnd}
                enabled={trimEnabled}
                onChangeRange={(s, e) => {
                  setTrimStart(s);
                  setTrimEnd(e);
                }}
                onToggleEnabled={setTrimEnabled}
                onReset={() => {
                  setTrimStart(0);
                  setTrimEnd(Math.round(preview?.duration || 0));
                }}
              />
            )}

            {formError && <div className="error-box">{formError}</div>}

            <button
              type="button"
              className="primary-btn full"
              onClick={handleDownload}
              disabled={fetchingPreview}
            >
              <Download size={16} />
              <span>{fetchingPreview ? "Fetching details..." : "Download to PC"}</span>
            </button>
          </div>

          {preview ? (
            <div className="preview-box">
              {preview.thumbnail && (
                <div className="preview-thumb-wrap">
                  <img src={preview.thumbnail} alt={preview.title} />
                  {preview.duration > 0 && (
                    <span className="preview-dur mono">{formatDuration(preview.duration)}</span>
                  )}
                </div>
              )}
              <div className="preview-meta">
                <div className="preview-title">{preview.title}</div>
                <div className="preview-sub">{preview.channel}</div>
                <div className="preview-badges">
                  <span className="mono-badge accent">
                    {selectedItem?.sub ?? mode.toUpperCase()} · {selectedItem?.label ?? selectedFormat}
                  </span>
                </div>
              </div>
            </div>
          ) : (
            <div className="studio-summary">
              <div className="studio-summary-label">Output preset</div>
              <div className="studio-summary-val mono">
                {selectedItem?.sub ?? mode.toUpperCase()} · {selectedItem?.label ?? selectedFormat}
              </div>
            </div>
          )}
        </section>

        <section className="panel queue-panel">
          <div className="queue-header">
            <div className="queue-title-block">
              <div className="queue-title-row">
                <h2>Local Downloads</h2>
                {jobs.length > 0 && (
                  <span className="mono-badge">
                    {completedCount} completed · {activeCount} active
                  </span>
                )}
              </div>
              <p className="muted truncate">
                Saved directly to <span className="mono">{settings?.download_dir ?? "Downloads"}</span>
              </p>
            </div>
            <div className="row-actions">
              <button
                type="button"
                className="secondary-btn"
                onClick={() => invoke("open_download_dir_cmd")}
                title="Open downloads folder"
              >
                <FolderOpen size={14} />
                Folder
              </button>
              {jobs.some((j) => j.status === "completed" || j.status === "failed" || j.status === "cancelled") && (
                <button
                  type="button"
                  className="ghost-btn"
                  onClick={async () => {
                    const remaining = await invoke<JobStatus[]>("clear_completed_jobs_cmd");
                    setJobs(remaining);
                  }}
                >
                  <Trash2 size={14} />
                  Clear
                </button>
              )}
            </div>
          </div>

          <div className="jobs-list">
            {jobs.length === 0 ? (
              <div className="empty-state">
                <Download size={28} />
                <div className="empty-title">No downloads yet</div>
                <div className="empty-sub">
                  Paste a link on the left or trigger a direct download from the Reelo browser extension.
                </div>
              </div>
            ) : (
              jobs.map((job) => (
                <div key={job.job_id} className={`job-card ${job.status}`}>
                  <div className="job-top">
                    <div className="job-title-wrap">
                      <div className="job-title">{job.video_title || job.url}</div>
                      <div className="job-badges">
                        <span className="pill neutral">{job.format.toUpperCase()}</span>
                        {job.source === "extension" && <span className="pill accent">Extension</span>}
                        {job.file_size_bytes ? (
                          <span className="muted-sm">{formatBytes(job.file_size_bytes)}</span>
                        ) : null}
                      </div>
                    </div>

                    <div className="job-actions">
                      {(job.status === "pending" || job.status === "processing") && (
                        <button
                          type="button"
                          className="ghost-btn"
                          onClick={() => invoke("cancel_job_cmd", { jobId: job.job_id })}
                        >
                          <XCircle size={14} />
                          Cancel
                        </button>
                      )}
                      {job.status === "completed" && job.file_path && (
                        <>
                          <button
                            type="button"
                            className="secondary-btn compact"
                            onClick={() => invoke("open_file_cmd", { path: job.file_path })}
                          >
                            <Play size={13} />
                            Open
                          </button>
                          <button
                            type="button"
                            className="ghost-btn"
                            onClick={() => invoke("reveal_file_cmd", { path: job.file_path })}
                            title="Show in Explorer"
                            aria-label="Show in Explorer"
                          >
                            <FolderOpen size={14} />
                          </button>
                        </>
                      )}
                      {job.status !== "pending" && job.status !== "processing" && (
                        <button
                          type="button"
                          className="ghost-btn danger-hover"
                          onClick={async () => {
                            try {
                              const updated = await invoke<JobStatus[]>("delete_job_cmd", {
                                jobId: job.job_id,
                              });
                              setJobs(updated);
                            } catch (err) {
                              setFormError(String(err));
                            }
                          }}
                          title={
                            job.status === "completed"
                              ? "Delete file from PC & remove"
                              : "Remove from list"
                          }
                          aria-label={
                            job.status === "completed"
                              ? "Delete file from PC and remove"
                              : "Remove from list"
                          }
                        >
                          <Trash2 size={14} />
                        </button>
                      )}
                    </div>
                  </div>

                  {(job.status === "pending" || job.status === "processing") && (
                    <div className="progress-wrap">
                      <div className="progress-meta">
                        <span>{job.message || "Processing..."}</span>
                        <span className="mono">
                          {job.progress}%{job.speed ? ` • ${job.speed}` : ""}
                          {job.eta ? ` • ETA ${job.eta}` : ""}
                        </span>
                      </div>
                      <div className="progress-bar">
                        <div className="progress-fill" style={{ width: `${job.progress}%` }} />
                      </div>
                    </div>
                  )}

                  {job.status === "completed" && (
                    <div className="job-done">
                      <CheckCircle2 size={14} />
                      <span className="mono truncate">{job.file_path}</span>
                    </div>
                  )}

                  {job.status === "failed" && (
                    <div className="job-err">{job.error || "Conversion failed"}</div>
                  )}
                </div>
              ))
            )}
          </div>
        </section>
      </main>

      {settings && (
        <SettingsModal
          open={settingsOpen}
          settings={settings}
          tools={tools}
          updateInfo={updateInfo}
          toolBusy={toolBusy}
          updateBusy={updateBusy}
          onClose={() => setSettingsOpen(false)}
          onSave={handleSaveSettings}
          onInstallYtDlp={async () => {
            setToolBusy("yt-dlp");
            try {
              setTools(await invoke<ToolStatus>("install_or_update_yt_dlp_cmd"));
            } finally {
              setToolBusy(null);
            }
          }}
          onInstallFfmpeg={async () => {
            setToolBusy("ffmpeg");
            try {
              setTools(await invoke<ToolStatus>("install_ffmpeg_cmd"));
            } finally {
              setToolBusy(null);
            }
          }}
          onCheckUpdates={handleCheckUpdates}
          onInstallUpdate={handleInstallUpdate}
        />
      )}
    </div>
  );
}

export default App;
