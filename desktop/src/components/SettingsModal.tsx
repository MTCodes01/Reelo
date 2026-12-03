import React from "react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { openUrl } from "@tauri-apps/plugin-opener";
import {
  CheckCircle2,
  DownloadCloud,
  FolderOpen,
  RefreshCw,
  ShieldCheck,
  Wrench,
  X,
} from "lucide-react";
import { AppSettings, ToolStatus, UpdateInfo } from "../types";

interface SettingsModalProps {
  open: boolean;
  settings: AppSettings;
  tools: ToolStatus | null;
  updateInfo: UpdateInfo | null;
  toolBusy: string | null;
  updateBusy: boolean;
  onClose: () => void;
  onSave: (next: AppSettings) => Promise<void>;
  onInstallYtDlp: () => Promise<void>;
  onInstallFfmpeg: () => Promise<void>;
  onCheckUpdates: () => Promise<void>;
  onInstallUpdate: () => Promise<void>;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  open,
  settings,
  tools,
  updateInfo,
  toolBusy,
  updateBusy,
  onClose,
  onSave,
  onInstallYtDlp,
  onInstallFfmpeg,
  onCheckUpdates,
  onInstallUpdate,
}) => {
  if (!open) return null;

  const pickDownloadFolder = async () => {
    const selected = await openDialog({
      directory: true,
      multiple: false,
      defaultPath: settings.download_dir,
      title: "Choose Download Folder",
    });
    if (typeof selected === "string" && selected) {
      await onSave({ ...settings, download_dir: selected });
    }
  };

  const pickCookieFile = async (field: "youtube_cookies_file" | "instagram_cookies_file") => {
    const selected = await openDialog({
      multiple: false,
      filters: [{ name: "Cookie files", extensions: ["txt"] }],
      title: "Select cookies.txt",
    });
    if (typeof selected === "string" && selected) {
      await onSave({ ...settings, [field]: selected });
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div>
            <h2>Settings &amp; Local Engine</h2>
            <p className="muted">Configure local downloads, browser extension bridge, and updates</p>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close settings">
            <X size={18} />
          </button>
        </div>

        <div className="modal-body">
          <section className="settings-group">
            <h3>Storage &amp; Output</h3>
            <div className="setting-row">
              <div>
                <div className="setting-label">Download Folder</div>
                <div className="setting-sub mono">{settings.download_dir}</div>
              </div>
              <button type="button" className="secondary-btn" onClick={pickDownloadFolder}>
                <FolderOpen size={15} />
                Browse
              </button>
            </div>
            <label className="setting-row clickable">
              <div>
                <div className="setting-label">Embed Cover Thumbnails</div>
                <div className="setting-sub">Attach artwork into MP3 &amp; short MP4 files</div>
              </div>
              <input
                type="checkbox"
                checked={settings.embed_thumbnails}
                onChange={(e) => onSave({ ...settings, embed_thumbnails: e.target.checked })}
              />
            </label>
          </section>

          <section className="settings-group">
            <h3>Browser Extension Bridge</h3>
            <label className="setting-row clickable">
              <div>
                <div className="setting-label">Allow Extension Direct Handoff</div>
                <div className="setting-sub">
                  Listens locally on <span className="mono">http://127.0.0.1:{settings.extension_bridge_port}</span>
                </div>
              </div>
              <input
                type="checkbox"
                checked={settings.extension_bridge_enabled}
                onChange={(e) =>
                  onSave({ ...settings, extension_bridge_enabled: e.target.checked })
                }
              />
            </label>
          </section>

          <section className="settings-group">
            <h3>App Updates</h3>
            <label className="setting-row clickable">
              <div>
                <div className="setting-label">Automatic Updates</div>
                <div className="setting-sub">
                  Automatically download &amp; install signed GitHub Releases when allowed
                </div>
              </div>
              <input
                type="checkbox"
                checked={settings.auto_update}
                onChange={(e) => onSave({ ...settings, auto_update: e.target.checked })}
              />
            </label>

            <div className="setting-row">
              <div>
                <div className="setting-label">
                  Current Version: <span className="mono">v{updateInfo?.current_version ?? "1.0.0"}</span>
                </div>
                <div className="setting-sub">
                  {updateInfo?.update_available
                    ? `Update available: v${updateInfo.latest_version}`
                    : updateInfo?.error
                    ? `Update check note: ${updateInfo.error}`
                    : "You are running the latest version"}
                </div>
              </div>
              <div className="row-actions">
                <button
                  type="button"
                  className="secondary-btn"
                  onClick={onCheckUpdates}
                  disabled={updateBusy}
                >
                  <RefreshCw size={14} className={updateBusy ? "spin" : ""} />
                  Check
                </button>
                {updateInfo?.update_available && (
                  <button
                    type="button"
                    className="primary-btn compact"
                    onClick={() =>
                      updateInfo.can_auto_install
                        ? onInstallUpdate()
                        : openUrl(updateInfo.release_url)
                    }
                    disabled={updateBusy}
                  >
                    <DownloadCloud size={14} />
                    {updateInfo.can_auto_install ? "Install Update" : "Download Release"}
                  </button>
                )}
              </div>
            </div>
          </section>

          <section className="settings-group">
            <h3>
              <Wrench size={14} /> Local Engine Tools (yt-dlp &amp; FFmpeg)
            </h3>
            <div className="setting-row">
              <div>
                <div className="setting-label">
                  yt-dlp{" "}
                  {tools?.yt_dlp_version ? (
                    <span className="pill ok">
                      <CheckCircle2 size={12} /> {tools.yt_dlp_version}
                    </span>
                  ) : (
                    <span className="pill warn">Missing</span>
                  )}
                </div>
                <div className="setting-sub mono">
                  {tools?.yt_dlp_path ?? `Will install to ${tools?.local_bin_dir ?? ""}`}
                </div>
              </div>
              <button
                type="button"
                className="secondary-btn"
                onClick={onInstallYtDlp}
                disabled={Boolean(toolBusy)}
              >
                {toolBusy === "yt-dlp"
                  ? "Updating..."
                  : tools?.yt_dlp_path
                  ? "Update yt-dlp"
                  : "Install yt-dlp"}
              </button>
            </div>

            <div className="setting-row">
              <div>
                <div className="setting-label">
                  FFmpeg{" "}
                  {tools?.ffmpeg_version ? (
                    <span className="pill ok">
                      <CheckCircle2 size={12} /> {tools.ffmpeg_version}
                    </span>
                  ) : (
                    <span className="pill warn">Missing</span>
                  )}
                </div>
                <div className="setting-sub mono">
                  {tools?.ffmpeg_path ?? "Required for MP3 conversion, 1080p+ muxing, and trimming"}
                </div>
              </div>
              <button
                type="button"
                className="secondary-btn"
                onClick={onInstallFfmpeg}
                disabled={Boolean(toolBusy)}
              >
                {toolBusy === "ffmpeg"
                  ? "Installing..."
                  : tools?.ffmpeg_path
                  ? "Reinstall FFmpeg"
                  : "Install FFmpeg"}
              </button>
            </div>
          </section>

          <section className="settings-group">
            <h3>
              <ShieldCheck size={14} /> Optional Cookies (Age-gated / Private)
            </h3>
            <div className="setting-row">
              <div>
                <div className="setting-label">YouTube cookies.txt</div>
                <div className="setting-sub mono">
                  {settings.youtube_cookies_file || "Not configured"}
                </div>
              </div>
              <div className="row-actions">
                <button
                  type="button"
                  className="secondary-btn"
                  onClick={() => pickCookieFile("youtube_cookies_file")}
                >
                  Select
                </button>
                {settings.youtube_cookies_file && (
                  <button
                    type="button"
                    className="ghost-btn"
                    onClick={() => onSave({ ...settings, youtube_cookies_file: null })}
                  >
                    Clear
                  </button>
                )}
              </div>
            </div>

            <div className="setting-row">
              <div>
                <div className="setting-label">Instagram cookies.txt</div>
                <div className="setting-sub mono">
                  {settings.instagram_cookies_file || "Not configured"}
                </div>
              </div>
              <div className="row-actions">
                <button
                  type="button"
                  className="secondary-btn"
                  onClick={() => pickCookieFile("instagram_cookies_file")}
                >
                  Select
                </button>
                {settings.instagram_cookies_file && (
                  <button
                    type="button"
                    className="ghost-btn"
                    onClick={() => onSave({ ...settings, instagram_cookies_file: null })}
                  >
                    Clear
                  </button>
                )}
              </div>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
};
