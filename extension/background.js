const DEFAULT_SETTINGS = {
  desktopPort: 47654,
  serverUrl: "http://localhost:7654",
  preferredMode: "auto", // auto | desktop | browser | server
  autoUpdate: true,
  showFloatingButton: true,
  theme: "dark",
};

const GITHUB_RELEASES_API = "https://api.github.com/repos/MTCodes01/Reelo/releases/latest";
const GITHUB_RELEASES_PAGE = "https://github.com/MTCodes01/Reelo/releases/latest";

async function getSettings() {
  return new Promise((resolve) => {
    chrome.storage.sync.get(DEFAULT_SETTINGS, (items) => resolve(items));
  });
}

function parseSemver(raw) {
  const cleaned = String(raw || "")
    .trim()
    .replace(/^extension-v/i, "")
    .replace(/^desktop-v/i, "")
    .replace(/^v/i, "")
    .split("-")[0];
  const parts = cleaned.split(".").map((n) => parseInt(n, 10));
  if (parts.some((n) => Number.isNaN(n))) return null;
  return [parts[0] || 0, parts[1] || 0, parts[2] || 0];
}

function isNewer(latest, current) {
  const a = parseSemver(latest);
  const b = parseSemver(current);
  if (!a || !b) return false;
  for (let i = 0; i < 3; i++) {
    if (a[i] > b[i]) return true;
    if (a[i] < b[i]) return false;
  }
  return false;
}

async function checkDesktopHealth(port) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 1400);
  try {
    const resp = await fetch(`http://127.0.0.1:${port}/health`, {
      signal: controller.signal,
    });
    if (!resp.ok) return { available: false };
    const data = await resp.json();
    return {
      available: data?.status === "ok",
      toolsReady: Boolean(data?.tools_ready),
      version: data?.version || null,
      downloadDir: data?.download_dir || null,
    };
  } catch {
    return { available: false };
  } finally {
    clearTimeout(timer);
  }
}

async function checkExtensionUpdates() {
  const currentVersion = chrome.runtime.getManifest().version;
  const settings = await getSettings();

  // Check Chrome's native update mechanism if update_url is configured
  try {
    if (chrome.runtime.requestUpdateCheck) {
      chrome.runtime.requestUpdateCheck((status, details) => {
        if (status === "update_available" && settings.autoUpdate) {
          chrome.runtime.reload();
        } else if (status === "update_available") {
          chrome.action.setBadgeText({ text: "NEW" });
          chrome.action.setBadgeBackgroundColor({ color: "#6366f1" });
        }
        void details;
      });
    }
  } catch {
    // Unpacked extensions do not support requestUpdateCheck
  }

  try {
    const resp = await fetch(GITHUB_RELEASES_API, {
      headers: { Accept: "application/vnd.github+json" },
    });
    if (!resp.ok) {
      return { currentVersion, updateAvailable: false, error: `HTTP ${resp.status}` };
    }
    const release = await resp.json();
    const latestTag = release.tag_name || "";
    const latestVersion = latestTag.replace(/^(extension-v|desktop-v|v)/i, "");
    const updateAvailable = isNewer(latestTag, currentVersion);

    const extAsset = (release.assets || []).find(
      (a) =>
        /reelo-extension.*\.zip$/i.test(a.name) ||
        /reelo-extension.*\.crx$/i.test(a.name)
    );

    const updateState = {
      currentVersion,
      latestVersion,
      updateAvailable,
      releaseUrl: release.html_url || GITHUB_RELEASES_PAGE,
      assetUrl: extAsset?.browser_download_url || null,
      assetName: extAsset?.name || null,
      checkedAt: Date.now(),
    };

    await chrome.storage.local.set({ updateState });

    if (updateAvailable) {
      chrome.action.setBadgeText({ text: "NEW" });
      chrome.action.setBadgeBackgroundColor({ color: "#6366f1" });

      // For unpacked/sideloaded installs where user opted into auto-updates,
      // avoid repeatedly re-downloading the same version zip.
      if (settings.autoUpdate && extAsset?.browser_download_url) {
        const { lastAutoDownloadedVersion } = await chrome.storage.local.get(
          "lastAutoDownloadedVersion"
        );
        if (lastAutoDownloadedVersion !== latestVersion) {
          await chrome.storage.local.set({ lastAutoDownloadedVersion: latestVersion });
          chrome.downloads.download({
            url: extAsset.browser_download_url,
            filename: extAsset.name,
            saveAs: false,
          });
        }
      }
    } else {
      chrome.action.setBadgeText({ text: "" });
    }

    return updateState;
  } catch (err) {
    return {
      currentVersion,
      updateAvailable: false,
      releaseUrl: GITHUB_RELEASES_PAGE,
      error: err.message,
    };
  }
}

chrome.runtime.onUpdateAvailable.addListener(async () => {
  const settings = await getSettings();
  if (settings.autoUpdate) {
    chrome.runtime.reload();
  } else {
    chrome.action.setBadgeText({ text: "NEW" });
    chrome.action.setBadgeBackgroundColor({ color: "#6366f1" });
  }
});

chrome.runtime.onInstalled.addListener(() => {
  chrome.alarms.create("reelo-update-check", { periodInMinutes: 360 });
  checkExtensionUpdates();
});

chrome.runtime.onStartup.addListener(() => {
  chrome.alarms.create("reelo-update-check", { periodInMinutes: 360 });
  checkExtensionUpdates();
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === "reelo-update-check") {
    checkExtensionUpdates();
  }
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type === "REELO_OPEN_POPUP") {
    if (chrome.action.openPopup) {
      chrome.action
        .openPopup()
        .then(() => sendResponse({ opened: true }))
        .catch(() => sendResponse({ opened: false }));
      return true;
    }
    sendResponse({ opened: false });
    return false;
  }

  if (msg?.type === "REELO_CHECK_HEALTH") {
    (async () => {
      const settings = await getSettings();
      const desktop = await checkDesktopHealth(settings.desktopPort);
      sendResponse({ desktop, settings });
    })();
    return true;
  }

  if (msg?.type === "REELO_CHECK_UPDATES") {
    checkExtensionUpdates().then(sendResponse);
    return true;
  }

  if (msg?.type === "REELO_BROWSER_DOWNLOAD") {
    const filename = msg.filename || undefined;
    chrome.downloads.download(
      {
        url: msg.url,
        filename,
        saveAs: Boolean(msg.saveAs),
      },
      (downloadId) => {
        if (chrome.runtime.lastError) {
          sendResponse({ ok: false, error: chrome.runtime.lastError.message });
        } else {
          sendResponse({ ok: true, downloadId });
        }
      }
    );
    return true;
  }

  return false;
});
