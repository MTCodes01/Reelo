use crate::models::{AppSettings, JobStatus};
use std::fs;
use std::path::PathBuf;

pub fn config_dir() -> PathBuf {
    let base = dirs::config_dir().unwrap_or_else(|| PathBuf::from("."));
    let dir = base.join("Reelo");
    let _ = fs::create_dir_all(&dir);
    dir
}

pub fn default_download_dir() -> PathBuf {
    let base = dirs::download_dir().unwrap_or_else(|| PathBuf::from("."));
    let dir = base.join("Reelo");
    let _ = fs::create_dir_all(&dir);
    dir
}

pub fn default_settings() -> AppSettings {
    AppSettings {
        download_dir: default_download_dir().to_string_lossy().to_string(),
        auto_update: true,
        extension_bridge_enabled: true,
        extension_bridge_port: 47654,
        embed_thumbnails: true,
        youtube_cookies_file: None,
        instagram_cookies_file: None,
        theme: "dark".to_string(),
    }
}

pub fn load_settings() -> AppSettings {
    let path = config_dir().join("settings.json");
    if let Ok(raw) = fs::read_to_string(&path) {
        if let Ok(parsed) = serde_json::from_str::<AppSettings>(&raw) {
            return parsed;
        }
    }
    let defaults = default_settings();
    let _ = save_settings(&defaults);
    defaults
}

pub fn save_settings(settings: &AppSettings) -> Result<(), String> {
    let path = config_dir().join("settings.json");
    let json = serde_json::to_string_pretty(settings).map_err(|e| e.to_string())?;
    fs::write(path, json).map_err(|e| e.to_string())
}

pub fn load_jobs() -> Vec<JobStatus> {
    let path = config_dir().join("jobs.json");
    if let Ok(raw) = fs::read_to_string(&path) {
        if let Ok(mut parsed) = serde_json::from_str::<Vec<JobStatus>>(&raw) {
            // Any job left processing on sudden exit becomes failed
            for job in &mut parsed {
                if job.status == "pending" || job.status == "processing" {
                    job.status = "failed".to_string();
                    job.error = Some("Interrupted when Reelo closed".to_string());
                }
            }
            return parsed;
        }
    }
    Vec::new()
}

pub fn save_jobs(jobs: &[JobStatus]) {
    let path = config_dir().join("jobs.json");
    let recent: Vec<&JobStatus> = jobs.iter().take(50).collect();
    if let Ok(json) = serde_json::to_string_pretty(&recent) {
        let _ = fs::write(path, json);
    }
}
