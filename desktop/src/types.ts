export type FormatType =
  | "mp3"
  | "mp3-48"
  | "mp3-64"
  | "mp3-128"
  | "mp3-240"
  | "mp3-320"
  | "mp4-360"
  | "mp4-720"
  | "mp4-1080"
  | "mp4-1440"
  | "mp4-2160"
  | "image-png"
  | "image-jpg"
  | "image-jpeg";

export type MediaMode = "audio" | "video" | "image";

export interface VideoInfo {
  title: string;
  channel: string;
  duration: number;
  thumbnail: string;
  video_id: string;
  webpage_url: string;
}

export interface JobStatus {
  job_id: string;
  url: string;
  status: "pending" | "processing" | "completed" | "failed" | "cancelled";
  progress: number;
  speed?: string | null;
  eta?: string | null;
  message?: string | null;
  error?: string | null;
  file_path?: string | null;
  file_size_bytes?: number | null;
  video_title?: string | null;
  thumbnail?: string | null;
  format: string;
  created_at: string;
  trim_start?: number | null;
  trim_end?: number | null;
  source: string;
}

export interface AppSettings {
  download_dir: string;
  auto_update: boolean;
  extension_bridge_enabled: boolean;
  extension_bridge_port: number;
  embed_thumbnails: boolean;
  youtube_cookies_file?: string | null;
  instagram_cookies_file?: string | null;
  theme: "dark" | "light";
}

export interface ToolStatus {
  yt_dlp_path?: string | null;
  yt_dlp_version?: string | null;
  ffmpeg_path?: string | null;
  ffmpeg_version?: string | null;
  ffprobe_path?: string | null;
  deno_path?: string | null;
  ready: boolean;
  local_bin_dir: string;
}

export interface UpdateInfo {
  current_version: string;
  latest_version?: string | null;
  update_available: boolean;
  release_url: string;
  release_notes?: string | null;
  published_at?: string | null;
  can_auto_install: boolean;
  error?: string | null;
}
