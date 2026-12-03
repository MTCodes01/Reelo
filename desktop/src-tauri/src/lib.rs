mod bridge;
mod converter;
mod models;
mod settings;
mod tools;
mod updater;

use crate::bridge::spawn_bridge_server;
use crate::converter::{fetch_video_info, start_conversion_job, AppState};
use crate::models::{AppSettings, ConvertRequest, JobStatus, ToolStatus, UpdateInfo, VideoInfo};
use crate::settings::{load_jobs, load_settings, save_jobs, save_settings};
use crate::tools::{get_tool_status, install_ffmpeg, install_or_update_yt_dlp};
use crate::updater::{check_updates, install_update};
use std::sync::Arc;
use tauri::{AppHandle, Manager, State};
use tauri_plugin_opener::OpenerExt;

#[tauri::command]
async fn get_settings(state: State<'_, Arc<AppState>>) -> Result<AppSettings, String> {
    Ok(state.settings.read().await.clone())
}

#[tauri::command]
async fn update_settings(
    state: State<'_, Arc<AppState>>,
    new_settings: AppSettings,
) -> Result<AppSettings, String> {
    save_settings(&new_settings)?;
    let mut guard = state.settings.write().await;
    *guard = new_settings.clone();
    Ok(new_settings)
}

#[tauri::command]
async fn get_tools_status(app: AppHandle) -> Result<ToolStatus, String> {
    Ok(get_tool_status(Some(&app)))
}

#[tauri::command]
async fn install_or_update_yt_dlp_cmd(app: AppHandle) -> Result<ToolStatus, String> {
    install_or_update_yt_dlp(&app).await?;
    Ok(get_tool_status(Some(&app)))
}

#[tauri::command]
async fn install_ffmpeg_cmd(app: AppHandle) -> Result<ToolStatus, String> {
    install_ffmpeg(&app).await?;
    Ok(get_tool_status(Some(&app)))
}

#[tauri::command]
async fn fetch_info_cmd(
    state: State<'_, Arc<AppState>>,
    app: AppHandle,
    url: String,
) -> Result<VideoInfo, String> {
    let current_settings = state.settings.read().await.clone();
    fetch_video_info(&url, &current_settings, Some(&app)).await
}

#[tauri::command]
async fn start_download_cmd(
    state: State<'_, Arc<AppState>>,
    app: AppHandle,
    request: ConvertRequest,
    prefetched: Option<VideoInfo>,
) -> Result<JobStatus, String> {
    start_conversion_job(Arc::clone(&state), Some(app), request, prefetched).await
}

#[tauri::command]
async fn cancel_job_cmd(
    state: State<'_, Arc<AppState>>,
    job_id: String,
) -> Result<(), String> {
    let mut tokens = state.cancel_tokens.lock().await;
    if let Some(tx) = tokens.remove(&job_id) {
        let _ = tx.send(());
    }
    Ok(())
}

fn prune_missing_jobs(jobs: &mut Vec<JobStatus>) -> bool {
    let before = jobs.len();
    jobs.retain(|j| {
        if j.status == "completed" {
            match &j.file_path {
                Some(p) => std::path::Path::new(p).exists(),
                None => false,
            }
        } else {
            true
        }
    });
    let changed = jobs.len() != before;
    if changed {
        save_jobs(jobs);
    }
    changed
}

#[tauri::command]
async fn get_jobs_cmd(state: State<'_, Arc<AppState>>) -> Result<Vec<JobStatus>, String> {
    let mut jobs = state.jobs.write().await;
    prune_missing_jobs(&mut jobs);
    Ok(jobs.clone())
}

#[tauri::command]
async fn delete_job_cmd(
    state: State<'_, Arc<AppState>>,
    job_id: String,
) -> Result<Vec<JobStatus>, String> {
    let file_to_delete = {
        let jobs = state.jobs.read().await;
        jobs.iter()
            .find(|j| j.job_id == job_id)
            .and_then(|j| j.file_path.clone())
    };

    if let Some(path) = file_to_delete {
        let p = std::path::Path::new(&path);
        if p.exists() {
            std::fs::remove_file(p).map_err(|e| format!("Failed to delete file: {e}"))?;
        }
    }

    let mut jobs = state.jobs.write().await;
    jobs.retain(|j| j.job_id != job_id);
    save_jobs(&jobs);
    Ok(jobs.clone())
}

#[tauri::command]
async fn clear_completed_jobs_cmd(state: State<'_, Arc<AppState>>) -> Result<Vec<JobStatus>, String> {
    let mut jobs = state.jobs.write().await;
    jobs.retain(|j| j.status == "pending" || j.status == "processing");
    save_jobs(&jobs);
    Ok(jobs.clone())
}

#[tauri::command]
async fn open_file_cmd(app: AppHandle, path: String) -> Result<(), String> {
    app.opener()
        .open_path(path, None::<&str>)
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn reveal_file_cmd(app: AppHandle, path: String) -> Result<(), String> {
    app.opener()
        .reveal_item_in_dir(path)
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn open_download_dir_cmd(
    state: State<'_, Arc<AppState>>,
    app: AppHandle,
) -> Result<(), String> {
    let dir = state.settings.read().await.download_dir.clone();
    let _ = std::fs::create_dir_all(&dir);
    app.opener()
        .open_path(dir, None::<&str>)
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn check_app_updates_cmd(app: AppHandle) -> Result<UpdateInfo, String> {
    Ok(check_updates(&app).await)
}

#[tauri::command]
async fn install_app_update_cmd(app: AppHandle) -> Result<(), String> {
    install_update(&app).await
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let initial_settings = load_settings();
    let mut initial_jobs = load_jobs();
    prune_missing_jobs(&mut initial_jobs);
    let bridge_port = initial_settings.extension_bridge_port;
    let app_state = Arc::new(AppState::new(initial_settings, initial_jobs));

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(Arc::clone(&app_state))
        .setup(move |app| {
            let handle = app.handle().clone();
            let state_for_bridge = Arc::clone(&app_state);
            tauri::async_runtime::spawn(async move {
                spawn_bridge_server(state_for_bridge, handle, bridge_port);
            });
            let _ = app.get_webview_window("main");
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_settings,
            update_settings,
            get_tools_status,
            install_or_update_yt_dlp_cmd,
            install_ffmpeg_cmd,
            fetch_info_cmd,
            start_download_cmd,
            cancel_job_cmd,
            get_jobs_cmd,
            delete_job_cmd,
            clear_completed_jobs_cmd,
            open_file_cmd,
            reveal_file_cmd,
            open_download_dir_cmd,
            check_app_updates_cmd,
            install_app_update_cmd,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Reelo Desktop");
}
