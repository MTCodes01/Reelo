export function normalizeSupportedUrl(raw: string): string {
  const url = raw.trim();
  const shorts = url.match(/(?:youtube\.com\/shorts\/)([^&\s?]+)/);
  if (shorts) {
    const proto = url.startsWith("http://") ? "http://" : "https://";
    return `${proto}www.youtube.com/watch?v=${shorts[1]}`;
  }
  const live = url.match(/(?:youtube\.com\/live\/)([^&\s?]+)/);
  if (live) {
    const proto = url.startsWith("http://") ? "http://" : "https://";
    return `${proto}www.youtube.com/watch?v=${live[1]}`;
  }
  if (url.includes("music.youtube.com")) {
    return url.replace("music.youtube.com", "www.youtube.com");
  }
  return url;
}

export function isValidSupportedUrl(raw: string): boolean {
  const url = raw.trim();
  const patterns = [
    /^(https?:\/\/)?(www\.|music\.)?(youtube\.com\/watch\?v=|youtu\.be\/)[\w-]+/i,
    /^(https?:\/\/)?(www\.|music\.)?youtube\.com\/watch\?.*v=[\w-]+/i,
    /^(https?:\/\/)?(www\.)?youtube\.com\/shorts\/[\w-]+/i,
    /^(https?:\/\/)?(www\.)?youtube\.com\/live\/[\w-]+/i,
    /^(https?:\/\/)?(www\.)?(instagram\.com|instagr\.am)\/(p|reels?|tv|share\/reel)\/[\w-]+\/?/i,
    /^(https?:\/\/)?([a-z0-9-]+\.)?pinterest\.[a-z.]+\/pin\/[\w-]+\/?/i,
    /^(https?:\/\/)?pin\.it\/[\w-]+\/?/i,
    /^(https?:\/\/)?([a-z0-9-]+\.)?pinimg\.com\/.+/i,
  ];
  return patterns.some((p) => p.test(url));
}

export function formatDuration(seconds: number): string {
  const total = Math.max(0, Math.round(seconds || 0));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  }
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export function parseTimestamp(str: string): number | null {
  const trimmed = str.trim();
  if (!trimmed) return null;
  if (/^\d+(\.\d+)?$/.test(trimmed)) {
    return Math.floor(parseFloat(trimmed));
  }
  const parts = trimmed.split(":").map(Number);
  if (parts.some(Number.isNaN)) return null;
  if (parts.length === 2) {
    const [m, s] = parts;
    if (m < 0 || s < 0 || s >= 60) return null;
    return m * 60 + s;
  }
  if (parts.length === 3) {
    const [h, m, s] = parts;
    if (h < 0 || m < 0 || m >= 60 || s < 0 || s >= 60) return null;
    return h * 3600 + m * 60 + s;
  }
  return null;
}

export function formatBytes(bytes?: number | null): string {
  if (!bytes || bytes <= 0) return "";
  const units = ["B", "KB", "MB", "GB"];
  let value = bytes;
  let idx = 0;
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024;
    idx += 1;
  }
  return `${value.toFixed(idx === 0 ? 0 : 1)} ${units[idx]}`;
}
