use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
pub enum FormatType {
    Mp3,
    #[serde(rename = "mp3-48")]
    Mp348,
    #[serde(rename = "mp3-64")]
    Mp364,
    #[serde(rename = "mp3-128")]
    Mp3128,
    #[serde(rename = "mp3-240")]
    Mp3240,
    #[serde(rename = "mp3-320")]
    Mp3320,
    #[serde(rename = "mp4-360")]
    Mp4360,
    #[serde(rename = "mp4-720")]
    Mp4720,
    #[serde(rename = "mp4-1080")]
    Mp41080,
    #[serde(rename = "mp4-1440")]
    Mp41440,
    #[serde(rename = "mp4-2160")]
    Mp42160,
    #[serde(rename = "image-png")]
    ImagePng,
    #[serde(rename = "image-jpg")]
    ImageJpg,
    #[serde(rename = "image-jpeg")]
    ImageJpeg,
}

impl FormatType {
    pub fn as_str(&self) -> &'static str {
        match self {
            FormatType::Mp3 => "mp3",
            FormatType::Mp348 => "mp3-48",
            FormatType::Mp364 => "mp3-64",
            FormatType::Mp3128 => "mp3-128",
            FormatType::Mp3240 => "mp3-240",
            FormatType::Mp3320 => "mp3-320",
            FormatType::Mp4360 => "mp4-360",
            FormatType::Mp4720 => "mp4-720",
            FormatType::Mp41080 => "mp4-1080",
            FormatType::Mp41440 => "mp4-1440",
            FormatType::Mp42160 => "mp4-2160",
            FormatType::ImagePng => "image-png",
            FormatType::ImageJpg => "image-jpg",
            FormatType::ImageJpeg => "image-jpeg",
        }
    }

    pub fn is_audio(&self) -> bool {
        matches!(
            self,
            FormatType::Mp3
                | FormatType::Mp348
                | FormatType::Mp364
                | FormatType::Mp3128
                | FormatType::Mp3240
                | FormatType::Mp3320
        )
    }

    pub fn is_image(&self) -> bool {
        matches!(
            self,
            FormatType::ImagePng | FormatType::ImageJpg | FormatType::ImageJpeg
        )
    }

    pub fn audio_bitrate(&self) -> &'static str {
        match self {
            FormatType::Mp348 => "48K",
            FormatType::Mp364 => "64K",
            FormatType::Mp3128 => "128K",
            FormatType::Mp3240 => "240K",
            FormatType::Mp3320 => "320K",
            _ => "192K",
        }
    }

    pub fn video_height(&self) -> Option<u32> {
        match self {
            FormatType::Mp4360 => Some(360),
            FormatType::Mp4720 => Some(720),
            FormatType::Mp41080 => Some(1080),
            FormatType::Mp41440 => Some(1440),
            FormatType::Mp42160 => Some(2160),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VideoInfo {
    pub title: String,
    pub channel: String,
    pub duration: f64,
    pub thumbnail: String,
    pub video_id: String,
    #[serde(default)]
    pub webpage_url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ConvertRequest {
    pub url: String,
    pub format: FormatType,
    #[serde(default)]
    pub start_time: Option<f64>,
    #[serde(default)]
    pub end_time: Option<f64>,
    #[serde(default)]
    pub source: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct JobStatus {
    pub job_id: String,
    pub url: String,
    pub status: String, // pending | processing | completed | failed | cancelled
    pub progress: u8,
    pub speed: Option<String>,
    pub eta: Option<String>,
    pub message: Option<String>,
    pub error: Option<String>,
    pub file_path: Option<String>,
    pub file_size_bytes: Option<u64>,
    pub video_title: Option<String>,
    pub thumbnail: Option<String>,
    pub format: String,
    pub created_at: String,
    pub trim_start: Option<f64>,
    pub trim_end: Option<f64>,
    pub source: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AppSettings {
    pub download_dir: String,
    pub auto_update: bool,
    pub extension_bridge_enabled: bool,
    pub extension_bridge_port: u16,
    pub embed_thumbnails: bool,
    pub youtube_cookies_file: Option<String>,
    pub instagram_cookies_file: Option<String>,
    pub theme: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ToolStatus {
    pub yt_dlp_path: Option<String>,
    pub yt_dlp_version: Option<String>,
    pub ffmpeg_path: Option<String>,
    pub ffmpeg_version: Option<String>,
    pub ffprobe_path: Option<String>,
    pub deno_path: Option<String>,
    pub ready: bool,
    pub local_bin_dir: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UpdateInfo {
    pub current_version: String,
    pub latest_version: Option<String>,
    pub update_available: bool,
    pub release_url: String,
    pub release_notes: Option<String>,
    pub published_at: Option<String>,
    pub can_auto_install: bool,
    pub error: Option<String>,
}
