use crate::models::UpdateInfo;
use serde::Deserialize;
use tauri::{AppHandle, Emitter};
use tauri_plugin_updater::UpdaterExt;

const GITHUB_RELEASES_API: &str = "https://api.github.com/repos/MTCodes01/Reelo/releases/latest";
const GITHUB_RELEASES_PAGE: &str = "https://github.com/MTCodes01/Reelo/releases/latest";

#[derive(Deserialize)]
struct GitHubRelease {
    tag_name: String,
    html_url: String,
    body: Option<String>,
    published_at: Option<String>,
}

fn parse_semver(raw: &str) -> Option<(u64, u64, u64)> {
    let cleaned = raw
        .trim()
        .trim_start_matches("desktop-v")
        .trim_start_matches("desktop-")
        .trim_start_matches('v');
    let core = cleaned.split('-').next()?;
    let mut parts = core.split('.');
    let major = parts.next()?.parse::<u64>().ok()?;
    let minor = parts.next().unwrap_or("0").parse::<u64>().ok()?;
    let patch = parts.next().unwrap_or("0").parse::<u64>().ok()?;
    Some((major, minor, patch))
}

fn is_newer(latest: &str, current: &str) -> bool {
    match (parse_semver(latest), parse_semver(current)) {
        (Some(l), Some(c)) => l > c,
        _ => false,
    }
}

pub async fn check_updates(app: &AppHandle) -> UpdateInfo {
    let current = env!("CARGO_PKG_VERSION").to_string();

    // 1. Try Tauri native updater first (checks latest.json signed manifest)
    if let Ok(updater) = app.updater() {
        if let Ok(Some(update)) = updater.check().await {
            return UpdateInfo {
                current_version: current,
                latest_version: Some(update.version.clone()),
                update_available: true,
                release_url: GITHUB_RELEASES_PAGE.to_string(),
                release_notes: update.body.clone(),
                published_at: update.date.map(|d| d.to_string()),
                can_auto_install: true,
                error: None,
            };
        }
    }

    // 2. Fallback to GitHub Releases REST API so unsigned/local builds also get update alerts
    let client = match reqwest::Client::builder()
        .user_agent("Reelo-Desktop/1.0")
        .build()
    {
        Ok(c) => c,
        Err(e) => {
            return UpdateInfo {
                current_version: current,
                latest_version: None,
                update_available: false,
                release_url: GITHUB_RELEASES_PAGE.to_string(),
                release_notes: None,
                published_at: None,
                can_auto_install: false,
                error: Some(e.to_string()),
            };
        }
    };

    match client.get(GITHUB_RELEASES_API).send().await {
        Ok(resp) if resp.status().is_success() => match resp.json::<GitHubRelease>().await {
            Ok(rel) => {
                let newer = is_newer(&rel.tag_name, &current);
                UpdateInfo {
                    current_version: current,
                    latest_version: Some(
                        rel.tag_name
                            .trim_start_matches("desktop-v")
                            .trim_start_matches('v')
                            .to_string(),
                    ),
                    update_available: newer,
                    release_url: rel.html_url,
                    release_notes: rel.body,
                    published_at: rel.published_at,
                    can_auto_install: false,
                    error: None,
                }
            }
            Err(e) => UpdateInfo {
                current_version: current,
                latest_version: None,
                update_available: false,
                release_url: GITHUB_RELEASES_PAGE.to_string(),
                release_notes: None,
                published_at: None,
                can_auto_install: false,
                error: Some(e.to_string()),
            },
        },
        Ok(resp) => UpdateInfo {
            current_version: current,
            latest_version: None,
            update_available: false,
            release_url: GITHUB_RELEASES_PAGE.to_string(),
            release_notes: None,
            published_at: None,
            can_auto_install: false,
            error: Some(format!("GitHub Releases returned HTTP {}", resp.status())),
        },
        Err(e) => UpdateInfo {
            current_version: current,
            latest_version: None,
            update_available: false,
            release_url: GITHUB_RELEASES_PAGE.to_string(),
            release_notes: None,
            published_at: None,
            can_auto_install: false,
            error: Some(e.to_string()),
        },
    }
}

pub async fn install_update(app: &AppHandle) -> Result<(), String> {
    #[cfg_attr(not(target_os = "windows"), allow(unused_mut))]
    let mut builder = app.updater_builder();

    // Ensure NSIS installs into the exact directory of the running executable
    // so pinned Taskbar / Start Menu shortcuts always point to the updated binary.
    #[cfg(target_os = "windows")]
    if let Some(install_dir) = std::env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(|d| d.to_path_buf()))
    {
        builder = builder.installer_arg(format!("/D={}", install_dir.display()));
    }

    let updater = builder
        .build()
        .map_err(|e| format!("Updater unavailable: {e}"))?;
    let update = updater
        .check()
        .await
        .map_err(|e| format!("Update check failed: {e}"))?
        .ok_or_else(|| "No signed update artifact available yet".to_string())?;

    let app_prog = app.clone();
    update
        .download_and_install(
            move |chunk, total| {
                let _ = app_prog.emit(
                    "update-download-progress",
                    serde_json::json!({ "chunk": chunk, "total": total }),
                );
            },
            || {},
        )
        .await
        .map_err(|e| format!("Update install failed: {e}"))?;

    app.restart();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_semver_comparison() {
        assert!(is_newer("v1.0.1", "1.0.0"));
        assert!(is_newer("desktop-v1.2.0", "1.1.9"));
        assert!(!is_newer("v1.0.0", "1.0.0"));
        assert!(!is_newer("v0.9.9", "1.0.0"));
    }
}
