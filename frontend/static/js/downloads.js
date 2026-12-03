const themeToggle = document.getElementById('theme-toggle');
const pwaInstallBtn = document.getElementById('pwa-install-btn');
const pwaInstallHint = document.getElementById('pwa-install-hint');

function setTheme(theme, persist = true) {
  const isLight = theme === 'light';
  document.documentElement.setAttribute('data-theme', isLight ? 'light' : 'dark');

  if (themeToggle) {
    themeToggle.setAttribute('aria-pressed', String(isLight));
    themeToggle.setAttribute('aria-label', isLight ? 'Switch to dark theme' : 'Switch to light theme');
    themeToggle.title = isLight ? 'Switch to dark theme' : 'Switch to light theme';
    themeToggle.innerHTML = isLight
      ? '<i class="fa-solid fa-moon" aria-hidden="true"></i>'
      : '<i class="fa-solid fa-sun" aria-hidden="true"></i>';
  }

  if (persist) {
    localStorage.setItem('reelo-theme', isLight ? 'light' : 'dark');
  }
}

setTheme(localStorage.getItem('reelo-theme') === 'light' ? 'light' : 'dark', false);

if (themeToggle) {
  themeToggle.addEventListener('click', () => {
    const isCurrentlyLight = document.documentElement.getAttribute('data-theme') === 'light';
    setTheme(isCurrentlyLight ? 'dark' : 'light');
  });
}

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/static/js/sw.js').catch(() => {});
}

let deferredPrompt = null;

window.addEventListener('beforeinstallprompt', (event) => {
  event.preventDefault();
  deferredPrompt = event;
  if (pwaInstallHint) {
    pwaInstallHint.textContent = 'Ready to install directly as a standalone app.';
  }
});

window.addEventListener('appinstalled', () => {
  deferredPrompt = null;
  if (pwaInstallBtn) {
    pwaInstallBtn.innerHTML = '<i class="fa-solid fa-check" aria-hidden="true"></i><span>Web App Installed</span>';
    pwaInstallBtn.disabled = true;
  }
  if (pwaInstallHint) {
    pwaInstallHint.innerHTML = 'Installed! Open Reelo from your desktop or app launcher.';
  }
});

if (pwaInstallBtn) {
  pwaInstallBtn.addEventListener('click', async () => {
    if (deferredPrompt) {
      await deferredPrompt.prompt();
      const { outcome } = await deferredPrompt.userChoice;
      deferredPrompt = null;
      if (outcome === 'accepted' && pwaInstallHint) {
        pwaInstallHint.textContent = 'Installing Reelo Web App...';
      }
      return;
    }

    const isApple = /iPad|iPhone|iPod|Macintosh/.test(navigator.userAgent) && !window.MSStream;
    if (pwaInstallHint) {
      pwaInstallHint.innerHTML = isApple
        ? 'In Safari, click <strong>Share</strong> &rarr; <strong>Add to Home Screen</strong> / <strong>Add to Dock</strong>.'
        : 'Click the <strong>Install</strong> icon in your browser address bar, or open <a href="/">Web Converter</a>.';
    }
  });
}
