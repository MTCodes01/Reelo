const FORMAT_OPTIONS = {
  audio: [
    { id: "mp3-48", label: "MP3 — 48 kbps" },
    { id: "mp3-64", label: "MP3 — 64 kbps" },
    { id: "mp3-128", label: "MP3 — 128 kbps (Recommended)" },
    { id: "mp3-240", label: "MP3 — 240 kbps" },
    { id: "mp3-320", label: "MP3 — 320 kbps" },
  ],
  video: [
    { id: "mp4-360", label: "MP4 — 360p" },
    { id: "mp4-720", label: "MP4 — 720p HD" },
    { id: "mp4-1080", label: "MP4 — 1080p FHD (Recommended)" },
    { id: "mp4-1440", label: "MP4 — 1440p QHD" },
    { id: "mp4-2160", label: "MP4 — 2160p 4K" },
  ],
  image: [
    { id: "image-png", label: "PNG — High Quality" },
    { id: "image-jpg", label: "JPG — Compressed" },
    { id: "image-jpeg", label: "JPEG — Compressed" },
  ],
};

const el = {
  extVersion: document.getElementById("ext-version"),
  engineStatus: document.getElementById("engine-status"),
  themeBtn: document.getElementById("theme-btn"),
  settingsBtn: document.getElementById("settings-btn"),
  updateBanner: document.getElementById("update-banner"),
  updateTitle: document.getElementById("update-title"),
  updateSub: document.getElementById("update-sub"),
  updateActionBtn: document.getElementById("update-action-btn"),

  mainView: document.getElementById("main-view"),
  settingsView: document.getElementById("settings-view"),

  urlInput: document.getElementById("url-input"),
  useTabBtn: document.getElementById("use-tab-btn"),
  routeHint: document.getElementById("route-hint"),
  formatSelect: document.getElementById("format-select"),
  trimToggleWrap: document.getElementById("trim-toggle-wrap"),
  trimEnable: document.getElementById("trim-enable"),
  trimBox: document.getElementById("trim-box"),
  trimStart: document.getElementById("trim-start"),
  trimEnd: document.getElementById("trim-end"),

  previewCard: document.getElementById("preview-card"),
  previewThumb: document.getElementById("preview-thumb"),
  previewTitle: document.getElementById("preview-title"),
  previewSub: document.getElementById("preview-sub"),

  downloadBtn: document.getElementById("download-btn"),
  progressBox: document.getElementById("progress-box"),
  progressLabel: document.getElementById("progress-label"),
  progressPct: document.getElementById("progress-pct"),
  progressFill: document.getElementById("progress-fill"),
  resultBox: document.getElementById("result-box"),
  resultText: document.getElementById("result-text"),
  resultActionBtn: document.getElementById("result-action-btn"),
  errorBox: document.getElementById("error-box"),

  backBtn: document.getElementById("back-btn"),
  settingServerUrl: document.getElementById("setting-server-url"),
  settingDesktopPort: document.getElementById("setting-desktop-port"),
  settingAutoUpdate: document.getElementById("setting-auto-update"),
  settingFloatingBtn: document.getElementById("setting-floating-btn"),
  checkUpdatesBtn: document.getElementById("check-updates-btn"),
  saveSettingsBtn: document.getElementById("save-settings-btn"),
  settingsStatus: document.getElementById("settings-status"),
};

let state = {
  route: "auto",
  mode: "audio",
  desktop: { available: false, toolsReady: false },
  settings: {
    desktopPort: 47654,
    serverUrl: "http://localhost:7654",
    preferredMode: "auto",
    autoUpdate: true,
    showFloatingButton: true,
    theme: "dark",
  },
  pageMedia: null,
  activeTabId: null,
};

function isSupportedUrl(url) {
  return /(youtube\.com|youtu\.be|instagram\.com|instagr\.am|pinterest\.|pin\.it|pinimg\.com)/i.test(
    url
  );
}

function parseTimestamp(str) {
  const s = (str || "").trim();
  if (!s) return null;
  if (/^\d+(\.\d+)?$/.test(s)) return Math.floor(parseFloat(s));
  const parts = s.split(":").map(Number);
  if (parts.some(Number.isNaN)) return null;
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return null;
}

function showError(msg) {
  el.errorBox.textContent = msg;
  el.errorBox.classList.remove("hidden");
  el.resultBox.classList.add("hidden");
}

function clearFeedback() {
  el.errorBox.classList.add("hidden");
  el.resultBox.classList.add("hidden");
  el.progressBox.classList.add("hidden");
}

function setProgress(label, pct) {
  el.progressBox.classList.remove("hidden");
  el.progressLabel.textContent = label;
  el.progressPct.textContent = `${pct}%`;
  el.progressFill.style.width = `${pct}%`;
}

function populateFormats(mode) {
  el.formatSelect.innerHTML = "";
  const list = FORMAT_OPTIONS[mode];
  for (const item of list) {
    const opt = document.createElement("option");
    opt.value = item.id;
    opt.textContent = item.label;
    el.formatSelect.appendChild(opt);
  }
  if (mode === "audio") el.formatSelect.value = "mp3-128";
  if (mode === "video") el.formatSelect.value = "mp4-1080";
  if (mode === "image") el.formatSelect.value = "image-png";

  el.trimToggleWrap.classList.toggle("hidden", mode === "image");
  if (mode === "image") {
    el.trimEnable.checked = false;
    el.trimBox.classList.add("hidden");
  }
}

function resolveEffectiveRoute() {
  if (state.route !== "auto") return state.route;
  if (state.desktop.available && state.desktop.toolsReady) return "desktop";
  if (state.pageMedia?.directStreams?.length) return "browser";
  return "server";
}

function updateRouteUI() {
  document.querySelectorAll(".route-btn").forEach((b) => {
    b.classList.toggle("active", b.dataset.route === state.route);
  });

  const effective = resolveEffectiveRoute();
  if (state.route === "auto") {
    if (effective === "desktop") {
      el.routeHint.textContent = "Auto -> Reelo Desktop App (full local conversion)";
    } else if (effective === "browser") {
      el.routeHint.textContent = "Auto -> In-browser direct stream (Desktop App offline)";
    } else {
      el.routeHint.textContent = `Auto -> Reelo Server (${state.settings.serverUrl})`;
    }
  } else if (state.route === "desktop") {
    el.routeHint.textContent = state.desktop.available
      ? "Local PC conversion via Reelo Desktop App"
      : "Reelo Desktop App is not running — launch it or switch route.";
  } else if (state.route === "browser") {
    el.routeHint.textContent =
      "Direct in-browser download for progressive video/image streams (no server).";
  } else {
    el.routeHint.textContent = `Remote conversion via ${state.settings.serverUrl}`;
  }
}

async function refreshTabMedia() {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab) return;
    state.activeTabId = tab.id;
    if (tab.url && isSupportedUrl(tab.url)) {
      el.urlInput.value = tab.url;
      try {
        const media = await chrome.tabs.sendMessage(tab.id, { type: "REELO_GET_PAGE_MEDIA" });
        if (media) {
          state.pageMedia = media;
          if (media.title) {
            el.previewTitle.textContent = media.title;
            el.previewSub.textContent = `${media.directStreams?.length || 0} direct stream(s) detected on page`;
            if (media.thumbnail) el.previewThumb.src = media.thumbnail;
            el.previewCard.classList.remove("hidden");
          }
        }
      } catch {
        // Content script may not be injected on this tab yet
      }
    }
  } catch {
    // Ignore tab query errors
  }
  updateRouteUI();
}

function renderUpdateBanner(updateState) {
  if (!updateState?.updateAvailable) {
    el.updateBanner.classList.add("hidden");
    return;
  }
  el.updateBanner.classList.remove("hidden");
  el.updateTitle.textContent = `New update available (v${updateState.latestVersion})`;
  el.updateSub.textContent = state.settings.autoUpdate
    ? "Auto-update enabled — download & reload when ready."
    : "Auto-update is off. Click Update to get the latest version.";

  el.updateActionBtn.onclick = () => {
    const targetUrl = updateState.assetUrl || updateState.releaseUrl;
    if (updateState.assetUrl) {
      chrome.runtime.sendMessage({
        type: "REELO_BROWSER_DOWNLOAD",
        url: updateState.assetUrl,
        filename: updateState.assetName || undefined,
        saveAs: true,
      });
    } else if (targetUrl) {
      chrome.tabs.create({ url: targetUrl });
    }
  };
}

async function runDesktopOrServerConversion(baseUrl, isDesktop) {
  const url = el.urlInput.value.trim();
  const format = el.formatSelect.value;
  const payload = { url, format };

  if (state.mode !== "image" && el.trimEnable.checked) {
    const start = parseTimestamp(el.trimStart.value);
    const end = parseTimestamp(el.trimEnd.value);
    if (start === null || end === null || end <= start) {
      throw new Error("Enter valid Trim Start and End times (e.g. 00:05 and 00:35).");
    }
    payload.start_time = start;
    payload.end_time = end;
  }

  setProgress(isDesktop ? "Fetching info locally..." : "Fetching info from server...", 5);
  const infoResp = await fetch(`${baseUrl}/api/info?url=${encodeURIComponent(url)}`);
  if (infoResp.ok) {
    const info = await infoResp.json();
    el.previewTitle.textContent = info.title;
    el.previewSub.textContent = info.channel || (isDesktop ? "Local Desktop" : "Reelo Server");
    if (info.thumbnail) el.previewThumb.src = info.thumbnail;
    el.previewCard.classList.remove("hidden");
  }

  const convResp = await fetch(`${baseUrl}/api/convert`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!convResp.ok) {
    const err = await convResp.json().catch(() => ({}));
    throw new Error(err.detail || `Conversion start failed (HTTP ${convResp.status})`);
  }

  const { job_id: jobId } = await convResp.json();

  let consecutiveErrors = 0;
  while (true) {
    await new Promise((r) => setTimeout(r, 1500));
    let stResp;
    try {
      stResp = await fetch(`${baseUrl}/api/status/${jobId}`);
    } catch (err) {
      consecutiveErrors += 1;
      if (consecutiveErrors >= 6) {
        throw new Error(err?.message || "Lost connection while polling status");
      }
      continue;
    }
    if (stResp.status === 404) {
      throw new Error("Conversion job not found on server");
    }
    if (!stResp.ok) {
      consecutiveErrors += 1;
      if (consecutiveErrors >= 6) {
        throw new Error(`Lost connection while polling status (HTTP ${stResp.status})`);
      }
      continue;
    }
    consecutiveErrors = 0;
    const st = await stResp.json();

    if (st.status === "completed") {
      setProgress("Complete!", 100);
      el.resultBox.classList.remove("hidden");

      if (isDesktop) {
        el.resultText.textContent = "Saved directly to your PC!";
        el.resultActionBtn.textContent = "Show Folder";
        el.resultActionBtn.classList.remove("hidden");
        el.resultActionBtn.onclick = () => {
          fetch(`${baseUrl}/api/open/${jobId}`, { method: "POST" });
        };
      } else {
        const downloadUrl = `${baseUrl}/api/download/${jobId}`;
        chrome.runtime.sendMessage({ type: "REELO_BROWSER_DOWNLOAD", url: downloadUrl });
        el.resultText.textContent = "Converted on server & downloading!";
        el.resultActionBtn.textContent = "Download Again";
        el.resultActionBtn.classList.remove("hidden");
        el.resultActionBtn.onclick = () => {
          chrome.runtime.sendMessage({ type: "REELO_BROWSER_DOWNLOAD", url: downloadUrl });
        };
      }
      return;
    }

    if (st.status === "failed" || st.status === "cancelled") {
      throw new Error(st.error || st.message || "Conversion failed");
    }

    setProgress(st.message || "Processing...", st.progress || 10);
  }
}

async function runInBrowserDirect() {
  if (!state.pageMedia?.directStreams?.length) {
    throw new Error(
      "No direct unencrypted stream found on this tab. Start Reelo Desktop or switch route to Server."
    );
  }

  if (state.mode === "audio") {
    throw new Error(
      "MP3 audio transcoding requires FFmpeg. Launch Reelo Desktop App or switch route to Server."
    );
  }

  const preferredKind = state.mode === "image" ? "image" : "video";
  const match =
    state.pageMedia.directStreams.find((s) => s.kind === preferredKind) ||
    state.pageMedia.directStreams[0];

  setProgress("Downloading directly in browser...", 50);
  const safeTitle = (state.pageMedia.title || "reelo_media")
    .replace(/[<>:"/\\|?*]+/g, " ")
    .trim()
    .slice(0, 80);
  const ext = match.kind === "image" ? "jpg" : "mp4";

  const res = await new Promise((resolve) => {
    chrome.runtime.sendMessage(
      {
        type: "REELO_BROWSER_DOWNLOAD",
        url: match.url,
        filename: `${safeTitle}.${ext}`,
      },
      resolve
    );
  });

  if (!res?.ok) {
    throw new Error(res?.error || "Browser download blocked by origin. Use Desktop App or Server.");
  }

  setProgress("Download started!", 100);
  el.resultBox.classList.remove("hidden");
  el.resultText.textContent = `Direct ${match.quality || preferredKind} download started in Chrome!`;
  el.resultActionBtn.classList.add("hidden");
}

async function handleDownloadClick() {
  clearFeedback();
  const url = el.urlInput.value.trim();
  if (!url) {
    showError("Enter or paste a URL first.");
    return;
  }
  if (!isSupportedUrl(url)) {
    showError("Please enter a valid YouTube, Instagram, or Pinterest URL.");
    return;
  }

  const effective = resolveEffectiveRoute();
  el.downloadBtn.disabled = true;
  try {
    if (effective === "desktop") {
      if (!state.desktop.available) {
        throw new Error("Reelo Desktop App is not running on this PC.");
      }
      await runDesktopOrServerConversion(`http://127.0.0.1:${state.settings.desktopPort}`, true);
    } else if (effective === "browser") {
      await runInBrowserDirect();
    } else {
      const serverBase = state.settings.serverUrl.replace(/\/+$/, "");
      await runDesktopOrServerConversion(serverBase, false);
    }
  } catch (err) {
    showError(err.message || String(err));
  } finally {
    el.downloadBtn.disabled = false;
  }
}

async function init() {
  el.extVersion.textContent = `v${chrome.runtime.getManifest().version}`;
  populateFormats(state.mode);

  const health = await new Promise((resolve) => {
    chrome.runtime.sendMessage({ type: "REELO_CHECK_HEALTH" }, resolve);
  });

  if (health?.settings) {
    state.settings = health.settings;
    state.route = health.settings.preferredMode || "auto";
    document.documentElement.dataset.theme =
      health.settings.theme === "light" ? "light" : "dark";
    el.settingServerUrl.value = health.settings.serverUrl;
    el.settingDesktopPort.value = health.settings.desktopPort;
    el.settingAutoUpdate.checked = Boolean(health.settings.autoUpdate);
    el.settingFloatingBtn.checked = Boolean(health.settings.showFloatingButton);
  }

  if (health?.desktop?.available) {
    state.desktop = health.desktop;
    el.engineStatus.textContent = health.desktop.toolsReady
      ? `Desktop App connected (v${health.desktop.version})`
      : "Desktop App connected (install tools in app)";
    el.engineStatus.classList.add("ok");
  } else {
    el.engineStatus.textContent = "Desktop App offline — Browser/Server ready";
  }

  const { updateState } = await chrome.storage.local.get("updateState");
  renderUpdateBanner(updateState);

  await refreshTabMedia();
}

document.querySelectorAll(".route-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    state.route = btn.dataset.route;
    updateRouteUI();
  });
});

document.querySelectorAll(".type-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".type-btn").forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");
    state.mode = btn.dataset.mode;
    populateFormats(state.mode);
  });
});

el.trimEnable.addEventListener("change", () => {
  el.trimBox.classList.toggle("hidden", !el.trimEnable.checked);
});

el.useTabBtn.addEventListener("click", refreshTabMedia);
el.downloadBtn.addEventListener("click", handleDownloadClick);

el.themeBtn.addEventListener("click", async () => {
  const next = document.documentElement.dataset.theme === "light" ? "dark" : "light";
  document.documentElement.dataset.theme = next;
  state.settings.theme = next;
  await chrome.storage.sync.set({ theme: next });
});

el.settingsBtn.addEventListener("click", () => {
  el.mainView.classList.add("hidden");
  el.settingsView.classList.remove("hidden");
});

el.backBtn.addEventListener("click", () => {
  el.settingsView.classList.add("hidden");
  el.mainView.classList.remove("hidden");
});

el.saveSettingsBtn.addEventListener("click", async () => {
  const serverUrl = el.settingServerUrl.value.trim() || "http://localhost:7654";
  const desktopPort = parseInt(el.settingDesktopPort.value, 10) || 47654;
  const autoUpdate = el.settingAutoUpdate.checked;
  const showFloatingButton = el.settingFloatingBtn.checked;

  state.settings = {
    ...state.settings,
    serverUrl,
    desktopPort,
    autoUpdate,
    showFloatingButton,
    preferredMode: state.route,
  };
  await chrome.storage.sync.set(state.settings);
  el.settingsStatus.textContent = "Settings saved.";
  updateRouteUI();
});

el.checkUpdatesBtn.addEventListener("click", async () => {
  el.settingsStatus.textContent = "Checking GitHub Releases...";
  const upd = await new Promise((resolve) => {
    chrome.runtime.sendMessage({ type: "REELO_CHECK_UPDATES" }, resolve);
  });
  renderUpdateBanner(upd);
  el.settingsStatus.textContent = upd?.updateAvailable
    ? `Update available: v${upd.latestVersion}`
    : upd?.error
    ? `Update check note: ${upd.error}`
    : `Up to date (v${upd?.currentVersion || "1.0.0"}).`;
});

init();
