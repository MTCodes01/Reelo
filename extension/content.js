(() => {
  const SUPPORTED_HOST_RE = /(youtube\.com|instagram\.com|pinterest\.)/i;
  if (!SUPPORTED_HOST_RE.test(location.hostname)) return;

  function getMeta(prop) {
    return (
      document.querySelector(`meta[property="${prop}"]`)?.getAttribute("content") ||
      document.querySelector(`meta[name="${prop}"]`)?.getAttribute("content") ||
      ""
    );
  }

  function collectDirectStreams() {
    const streams = [];
    const seen = new Set();

    const addStream = (url, kind, quality) => {
      if (!url || url.startsWith("blob:") || url.startsWith("data:") || seen.has(url)) return;
      seen.add(url);
      streams.push({ url, kind, quality });
    };

    const ogVideo = getMeta("og:video") || getMeta("og:video:secure_url");
    if (ogVideo) addStream(ogVideo, "video", "direct");

    document.querySelectorAll("video").forEach((video) => {
      const src = video.currentSrc || video.src;
      if (src) addStream(src, "video", "progressive");
      video.querySelectorAll("source").forEach((s) => {
        if (s.src) addStream(s.src, "video", "source");
      });
    });

    // Try extracting YouTube progressive formats embedded in page JSON scripts
    if (location.hostname.includes("youtube.com")) {
      try {
        for (const script of document.querySelectorAll("script")) {
          const text = script.textContent || "";
          if (!text.includes("ytInitialPlayerResponse")) continue;
          const marker = "ytInitialPlayerResponse = ";
          const idx = text.indexOf(marker);
          if (idx === -1) continue;
          const jsonText = text.slice(idx + marker.length).split(";\n")[0].replace(/;$/, "");
          const parsed = JSON.parse(jsonText);
          const formats = parsed?.streamingData?.formats || [];
          for (const f of formats) {
            if (f.url) {
              addStream(f.url, "video", f.qualityLabel || "360p");
            }
          }
          break;
        }
      } catch {
        // Ignore player response parse failures on dynamic navigation
      }
    }

    // Pinterest & Instagram high-res image fallbacks
    const ogImage = getMeta("og:image");
    if (ogImage) addStream(ogImage, "image", "preview");

    if (location.hostname.includes("pinterest.")) {
      document.querySelectorAll('img[src*="pinimg.com"]').forEach((img) => {
        if (img.naturalWidth >= 300) {
          const orig = img.src.replace(/\/\d+x\//, "/originals/");
          addStream(orig, "image", "original");
        }
      });
    }

    if (location.hostname.includes("instagram.com")) {
      document.querySelectorAll("article img, main img").forEach((img) => {
        if (img.naturalWidth >= 400 && img.src) {
          addStream(img.src, "image", "photo");
        }
      });
    }

    return streams;
  }

  function getPageMedia() {
    const title = (
      getMeta("og:title") ||
      document.title.replace(/\s*-\s*YouTube$/, "") ||
      "Reelo Media"
    ).trim();
    const thumbnail = getMeta("og:image") || "";
    const directStreams = collectDirectStreams();
    return {
      url: location.href,
      title,
      thumbnail,
      directStreams,
    };
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg?.type === "REELO_GET_PAGE_MEDIA") {
      sendResponse(getPageMedia());
      return true;
    }
    return false;
  });

  // Subtle floating action pill on supported media pages
  let buttonEl = null;

  function removeFloatingButton() {
    if (buttonEl) {
      buttonEl.remove();
      buttonEl = null;
    }
  }

  function isMediaViewUrl(href) {
    return (
      /youtube\.com\/(watch|shorts|live)/i.test(href) ||
      /instagram\.com\/(p|reel|reels|tv)\//i.test(href) ||
      /pinterest\.[^/]+\/pin\//i.test(href)
    );
  }

  function renderFloatingButton() {
    if (!isMediaViewUrl(location.href)) {
      removeFloatingButton();
      return;
    }
    if (buttonEl) return;

    const btn = document.createElement("button");
    btn.id = "reelo-ext-floating-btn";
    btn.type = "button";
    btn.title = "Download with Reelo";
    btn.innerHTML =
      '<span style="display:inline-flex;align-items:center;gap:6px;">' +
      '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">' +
      '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>' +
      '<polyline points="7 10 12 15 17 10"/>' +
      '<line x1="12" y1="15" x2="12" y2="3"/></svg>' +
      "<span>Reelo</span></span>";

    Object.assign(btn.style, {
      position: "fixed",
      bottom: "22px",
      right: "22px",
      zIndex: "2147483646",
      background: "#6366f1",
      color: "#ffffff",
      border: "1px solid rgba(255,255,255,0.22)",
      borderRadius: "999px",
      padding: "9px 14px",
      fontFamily: "Inter, system-ui, -apple-system, sans-serif",
      fontSize: "13px",
      fontWeight: "600",
      cursor: "pointer",
      boxShadow: "0 8px 24px rgba(15, 23, 42, 0.35)",
      transition: "transform 0.15s ease, background 0.15s ease",
    });

    btn.addEventListener("mouseenter", () => {
      btn.style.background = "#4f46e5";
      btn.style.transform = "translateY(-1px)";
    });
    btn.addEventListener("mouseleave", () => {
      btn.style.background = "#6366f1";
      btn.style.transform = "translateY(0)";
    });

    btn.addEventListener("click", () => {
      chrome.runtime.sendMessage({ type: "REELO_OPEN_POPUP", url: location.href }, (res) => {
        if (chrome.runtime.lastError || !res?.opened) {
          btn.textContent = "Click Reelo icon in toolbar";
          setTimeout(() => {
            if (buttonEl) removeFloatingButton(), renderFloatingButton();
          }, 2200);
        }
      });
    });

    document.body.appendChild(btn);
    buttonEl = btn;
  }

  function syncButtonVisibility() {
    chrome.storage.sync.get({ showFloatingButton: true }, (items) => {
      if (items.showFloatingButton) renderFloatingButton();
      else removeFloatingButton();
    });
  }

  syncButtonVisibility();

  let lastHref = location.href;
  const observer = new MutationObserver(() => {
    if (location.href !== lastHref) {
      lastHref = location.href;
      syncButtonVisibility();
    }
  });
  observer.observe(document.documentElement, { childList: true, subtree: true });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "sync" && changes.showFloatingButton) {
      syncButtonVisibility();
    }
  });
})();
