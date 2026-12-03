use crate::models::{AppSettings, ConvertRequest, FormatType, JobStatus, VideoInfo};
use crate::settings::save_jobs;
use crate::tools::{apply_no_window_std, apply_no_window_tokio, resolve_tool, yt_dlp_supports_flag};
use chrono::Utc;
use regex::Regex;
use serde_json::Value;
use std::collections::HashMap;
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::Arc;
use tauri::{AppHandle, Emitter};
use tokio::io::{AsyncBufReadExt, BufReader};
use tokio::sync::{oneshot, Mutex, RwLock};
use uuid::Uuid;

pub struct AppState {
    pub settings: RwLock<AppSettings>,
    pub jobs: RwLock<Vec<JobStatus>>,
    pub cancel_tokens: Mutex<HashMap<String, oneshot::Sender<()>>>,
}

impl AppState {
    pub fn new(settings: AppSettings, jobs: Vec<JobStatus>) -> Self {
        Self {
            settings: RwLock::new(settings),
            jobs: RwLock::new(jobs),
            cancel_tokens: Mutex::new(HashMap::new()),
        }
    }
}

pub fn normalize_url(url: &str) -> String {
    let trimmed = url.trim();

    if let Ok(re_shorts) = Regex::new(r"(?:youtube\.com/shorts/)([^&\s?]+)") {
        if let Some(cap) = re_shorts.captures(trimmed) {
            if let Some(id) = cap.get(1) {
                let proto = if trimmed.starts_with("http://") {
                    "http://"
                } else {
                    "https://"
                };
                return format!("{proto}www.youtube.com/watch?v={}", id.as_str());
            }
        }
    }

    if let Ok(re_live) = Regex::new(r"(?:youtube\.com/live/)([^&\s?]+)") {
        if let Some(cap) = re_live.captures(trimmed) {
            if let Some(id) = cap.get(1) {
                let proto = if trimmed.starts_with("http://") {
                    "http://"
                } else {
                    "https://"
                };
                return format!("{proto}www.youtube.com/watch?v={}", id.as_str());
            }
        }
    }

    let work = if trimmed.contains("music.youtube.com") {
        trimmed.replace("music.youtube.com", "www.youtube.com")
    } else {
        trimmed.to_string()
    };

    if let Ok(re_youtu_be) = Regex::new(r"(?:youtu\.be/)([A-Za-z0-9_-]+)") {
        if let Some(cap) = re_youtu_be.captures(&work) {
            if let Some(id) = cap.get(1) {
                let proto = if work.starts_with("http://") {
                    "http://"
                } else {
                    "https://"
                };
                return format!("{proto}www.youtube.com/watch?v={}", id.as_str());
            }
        }
    }

    if work.contains("youtube.com/watch") {
        if let Ok(re_v) = Regex::new(r"[?&]v=([A-Za-z0-9_-]+)") {
            if let Some(cap) = re_v.captures(&work) {
                if let Some(id) = cap.get(1) {
                    let proto = if work.starts_with("http://") {
                        "http://"
                    } else {
                        "https://"
                    };
                    return format!("{proto}www.youtube.com/watch?v={}", id.as_str());
                }
            }
        }
    }

    work
}

pub fn is_instagram(url: &str) -> bool {
    url.contains("instagram.com") || url.contains("instagr.am")
}

pub fn is_youtube(url: &str) -> bool {
    url.contains("youtube.com") || url.contains("youtu.be")
}

fn sanitize_filename(name: &str) -> String {
    let invalid = ['<', '>', ':', '"', '/', '\\', '|', '?', '*'];
    let cleaned: String = name
        .chars()
        .map(|c| {
            if invalid.contains(&c) || c.is_control() {
                ' '
            } else {
                c
            }
        })
        .collect();
    let collapsed = cleaned.split_whitespace().collect::<Vec<_>>().join(" ");
    let trimmed = collapsed.trim_matches('.').trim();
    let max_len = 110;
    let truncated: String = trimmed.chars().take(max_len).collect();
    if truncated.is_empty() {
        "reelo_download".to_string()
    } else {
        truncated
    }
}

fn unique_dest_path(dir: &Path, stem: &str, ext: &str) -> PathBuf {
    let clean_ext = ext.trim_start_matches('.');
    let mut candidate = dir.join(format!("{stem}.{clean_ext}"));
    if !candidate.exists() {
        return candidate;
    }
    for idx in 2..1000 {
        candidate = dir.join(format!("{stem} ({idx}).{clean_ext}"));
        if !candidate.exists() {
            return candidate;
        }
    }
    dir.join(format!("{stem}_{}.{clean_ext}", Uuid::new_v4()))
}

fn append_platform_args(
    args: &mut Vec<String>,
    url: &str,
    settings: &AppSettings,
    yt_dlp_path: &Path,
    deno_path: Option<&Path>,
) {
    if is_instagram(url) {
        args.push("--user-agent".into());
        args.push("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36".into());
        args.push("--add-header".into());
        args.push("Referer:https://www.instagram.com/".into());
        args.push("--add-header".into());
        args.push("Accept-Language:en-US,en;q=0.9".into());
        args.push("--extractor-retries".into());
        args.push("5".into());
        if let Some(cookie) = &settings.instagram_cookies_file {
            if !cookie.is_empty() && Path::new(cookie).is_file() {
                args.push("--cookies".into());
                args.push(cookie.clone());
            }
        }
    } else {
        if yt_dlp_supports_flag(yt_dlp_path, "--remote-components") {
            args.push("--remote-components".into());
            args.push("ejs:github".into());
        }
        args.push("--extractor-args".into());
        args.push(
            "youtube:player_client=tv_samsung,visionos,web_safari,web,mweb,android,ios".into(),
        );
        if let Some(deno) = deno_path {
            if yt_dlp_supports_flag(yt_dlp_path, "--js-runtimes") {
                args.push("--js-runtimes".into());
                args.push(format!("deno:{}", deno.to_string_lossy()));
            }
        }
        if let Some(cookie) = &settings.youtube_cookies_file {
            if !cookie.is_empty() && Path::new(cookie).is_file() {
                args.push("--cookies".into());
                args.push(cookie.clone());
            }
        }
    }
}

pub async fn fetch_video_info(
    raw_url: &str,
    settings: &AppSettings,
    app: Option<&AppHandle>,
) -> Result<VideoInfo, String> {
    let url = normalize_url(raw_url);
    let yt_dlp = resolve_tool("yt-dlp", app)
        .ok_or_else(|| "yt-dlp is not installed. Open Settings -> Tools to install it in one click.".to_string())?;
    let deno = resolve_tool("deno", app);

    let mut args = vec![
        "--dump-single-json".to_string(),
        "--no-playlist".to_string(),
        "--skip-download".to_string(),
        "--no-warnings".to_string(),
        "--ignore-no-formats-error".to_string(),
        "--socket-timeout".to_string(),
        "15".to_string(),
        "--extractor-retries".to_string(),
        "2".to_string(),
    ];

    append_platform_args(&mut args, &url, settings, &yt_dlp, deno.as_deref());
    args.push(url.clone());

    let mut cmd = tokio::process::Command::new(&yt_dlp);
    cmd.args(&args).stdout(Stdio::piped()).stderr(Stdio::piped());
    apply_no_window_tokio(&mut cmd);

    let output = cmd
        .output()
        .await
        .map_err(|e| format!("Failed to launch yt-dlp: {e}"))?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(if stderr.is_empty() {
            "Failed to fetch video metadata".to_string()
        } else {
            stderr
        });
    }

    let json: Value = serde_json::from_slice(&output.stdout)
        .map_err(|e| format!("Invalid metadata returned by yt-dlp: {e}"))?;

    let title = json
        .get("title")
        .and_then(|v| v.as_str())
        .unwrap_or("Untitled Video")
        .to_string();
    let channel = json
        .get("uploader")
        .or_else(|| json.get("channel"))
        .and_then(|v| v.as_str())
        .unwrap_or("Unknown")
        .to_string();
    let duration = json
        .get("duration")
        .and_then(|v| v.as_f64())
        .unwrap_or(0.0);
    let thumbnail = json
        .get("thumbnail")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let video_id = json
        .get("id")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let webpage_url = json
        .get("webpage_url")
        .and_then(|v| v.as_str())
        .unwrap_or(&url)
        .to_string();

    Ok(VideoInfo {
        title,
        channel,
        duration,
        thumbnail,
        video_id,
        webpage_url,
    })
}

async fn update_job<F>(state: &Arc<AppState>, app: Option<&AppHandle>, job_id: &str, f: F)
where
    F: FnOnce(&mut JobStatus),
{
    let mut updated: Option<JobStatus> = None;
    {
        let mut jobs = state.jobs.write().await;
        if let Some(job) = jobs.iter_mut().find(|j| j.job_id == job_id) {
            f(job);
            updated = Some(job.clone());
        }
        save_jobs(&jobs);
    }
    if let (Some(handle), Some(job)) = (app, updated) {
        let _ = handle.emit("job-updated", job);
    }
}

pub async fn start_conversion_job(
    state: Arc<AppState>,
    app: Option<AppHandle>,
    req: ConvertRequest,
    prefetched: Option<VideoInfo>,
) -> Result<JobStatus, String> {
    let settings = state.settings.read().await.clone();
    let url = normalize_url(&req.url);
    let job_id = Uuid::new_v4().to_string();

    let job = JobStatus {
        job_id: job_id.clone(),
        url: url.clone(),
        status: "pending".to_string(),
        progress: 0,
        speed: None,
        eta: None,
        message: Some("Queued locally...".to_string()),
        error: None,
        file_path: None,
        file_size_bytes: None,
        video_title: prefetched.as_ref().map(|i| i.title.clone()),
        thumbnail: prefetched.as_ref().map(|i| i.thumbnail.clone()),
        format: req.format.as_str().to_string(),
        created_at: Utc::now().to_rfc3339(),
        trim_start: req.start_time,
        trim_end: req.end_time,
        source: req.source.clone().unwrap_or_else(|| "desktop".to_string()),
    };

    {
        let mut jobs = state.jobs.write().await;
        jobs.insert(0, job.clone());
        if jobs.len() > 100 {
            jobs.truncate(100);
        }
        save_jobs(&jobs);
    }
    if let Some(handle) = &app {
        let _ = handle.emit("job-updated", &job);
    }

    let (cancel_tx, cancel_rx) = oneshot::channel::<()>();
    {
        let mut tokens = state.cancel_tokens.lock().await;
        tokens.insert(job_id.clone(), cancel_tx);
    }

    let state_clone = Arc::clone(&state);
    let app_clone = app.clone();
    let job_id_clone = job_id.clone();
    let format = req.format.clone();
    let start_time = req.start_time;
    let end_time = req.end_time;

    tokio::spawn(async move {
        execute_job(
            state_clone,
            app_clone,
            job_id_clone,
            url,
            format,
            start_time,
            end_time,
            settings,
            prefetched,
            cancel_rx,
        )
        .await;
    });

    Ok(job)
}

#[allow(clippy::too_many_arguments)]
async fn execute_job(
    state: Arc<AppState>,
    app: Option<AppHandle>,
    job_id: String,
    url: String,
    format: FormatType,
    start_time: Option<f64>,
    end_time: Option<f64>,
    settings: AppSettings,
    prefetched: Option<VideoInfo>,
    mut cancel_rx: oneshot::Receiver<()>,
) {
    let app_ref = app.as_ref();

    let yt_dlp = match resolve_tool("yt-dlp", app_ref) {
        Some(p) => p,
        None => {
            update_job(&state, app_ref, &job_id, |j| {
                j.status = "failed".to_string();
                j.error = Some("yt-dlp is not installed. Open Settings -> Tools to install it.".to_string());
                j.message = Some("Missing yt-dlp".to_string());
            })
            .await;
            return;
        }
    };

    let ffmpeg = resolve_tool("ffmpeg", app_ref);
    if ffmpeg.is_none() && !format.is_image() {
        update_job(&state, app_ref, &job_id, |j| {
            j.status = "failed".to_string();
            j.error = Some("FFmpeg is not installed. Open Settings -> Tools to install it.".to_string());
            j.message = Some("Missing FFmpeg".to_string());
        })
        .await;
        return;
    }

    let ffprobe = resolve_tool("ffprobe", app_ref);
    let deno = resolve_tool("deno", app_ref);

    update_job(&state, app_ref, &job_id, |j| {
        j.status = "processing".to_string();
        j.progress = 5;
        j.message = Some("Fetching media details...".to_string());
    })
    .await;

    let info = match prefetched {
        Some(v) => v,
        None => match fetch_video_info(&url, &settings, app_ref).await {
            Ok(v) => v,
            Err(e) => {
                update_job(&state, app_ref, &job_id, |j| {
                    j.status = "failed".to_string();
                    j.error = Some(e);
                    j.message = Some("Metadata fetch failed".to_string());
                })
                .await;
                return;
            }
        },
    };

    update_job(&state, app_ref, &job_id, |j| {
        j.video_title = Some(info.title.clone());
        j.thumbnail = Some(info.thumbnail.clone());
        j.progress = 10;
        j.message = Some("Starting download...".to_string());
    })
    .await;

    let download_dir = PathBuf::from(&settings.download_dir);
    if let Err(e) = fs::create_dir_all(&download_dir) {
        update_job(&state, app_ref, &job_id, |j| {
            j.status = "failed".to_string();
            j.error = Some(format!("Cannot create download folder: {e}"));
        })
        .await;
        return;
    }

    let work_dir = download_dir.join(".reelo-tmp").join(&job_id);
    if let Err(e) = fs::create_dir_all(&work_dir) {
        update_job(&state, app_ref, &job_id, |j| {
            j.status = "failed".to_string();
            j.error = Some(format!("Cannot create temp workspace: {e}"));
        })
        .await;
        return;
    }

    let out_template = work_dir.join(format!("{job_id}.%(ext)s"));
    let long_video = info.duration > 1800.0;
    let should_embed_thumb = settings.embed_thumbnails && !long_video;
    let has_trim = matches!((start_time, end_time), (Some(s), Some(e)) if e > s) && !format.is_image();

    let mut args: Vec<String> = vec![
        "--no-playlist".into(),
        "--newline".into(),
        "--no-color".into(),
        "--force-ipv4".into(),
        "--no-check-certificates".into(),
        "--extractor-retries".into(),
        "3".into(),
        "--fragment-retries".into(),
        "10".into(),
        "--skip-unavailable-fragments".into(),
        "--socket-timeout".into(),
        "30".into(),
        "--ignore-no-formats-error".into(),
        "--progress-template".into(),
        "download:REELO_PROG:%(progress._percent_str)s|%(progress._speed_str)s|%(progress._eta_str)s".into(),
        "-o".into(),
        out_template.to_string_lossy().to_string(),
    ];

    if let Some(ref ff_path) = ffmpeg {
        args.push("--ffmpeg-location".into());
        args.push(ff_path.to_string_lossy().to_string());
    }

    append_platform_args(&mut args, &url, &settings, &yt_dlp, deno.as_deref());

    if has_trim {
        if let (Some(s), Some(e)) = (start_time, end_time) {
            args.push("--download-sections".into());
            args.push(format!("*{s:.2}-{e:.2}"));
            args.push("--force-keyframes-at-cuts".into());
        }
    }

    if format.is_image() {
        let target_fmt = if format == FormatType::ImagePng {
            "png"
        } else {
            "jpg"
        };
        args.push("--skip-download".into());
        args.push("--write-thumbnail".into());
        args.push("--convert-thumbnails".into());
        args.push(target_fmt.into());
    } else if format.is_audio() {
        let audio_fmt = "bestaudio[ext=m4a][protocol!*=m3u8]/bestaudio[protocol!*=m3u8]/bestaudio[ext=m4a]/bestaudio/best";
        args.push("-f".into());
        args.push(audio_fmt.into());
        args.push("-x".into());
        args.push("--audio-format".into());
        args.push("mp3".into());
        args.push("--audio-quality".into());
        args.push(format.audio_bitrate().into());
        args.push("--embed-metadata".into());
        if should_embed_thumb {
            args.push("--embed-thumbnail".into());
        }
    } else {
        let fmt = if let Some(h) = format.video_height() {
            format!(
                "bestvideo[ext=mp4][height<={h}][protocol!*=m3u8]+bestaudio[ext=m4a][protocol!*=m3u8]/bestvideo[height<={h}][protocol!*=m3u8]+bestaudio[protocol!*=m3u8]/bestvideo[ext=mp4][height<={h}]+bestaudio[ext=m4a]/bestvideo[height<={h}]+bestaudio/best[height<={h}]/best"
            )
        } else if is_youtube(&url) {
            "bestvideo[ext=mp4][protocol!*=m3u8]+bestaudio[ext=m4a][protocol!*=m3u8]/bestvideo[protocol!*=m3u8]+bestaudio[protocol!*=m3u8]/bestvideo[ext=mp4]+bestaudio[ext=m4a]/bestvideo+bestaudio/best".to_string()
        } else {
            "best".to_string()
        };
        args.push("-f".into());
        args.push(fmt);
        args.push("--merge-output-format".into());
        args.push("mp4".into());
        args.push("--embed-metadata".into());
        if should_embed_thumb {
            args.push("--embed-thumbnail".into());
        }
    }

    args.push(url.clone());

    let mut cmd = tokio::process::Command::new(&yt_dlp);
    cmd.args(&args)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    apply_no_window_tokio(&mut cmd);

    let mut child = match cmd.spawn() {
        Ok(c) => c,
        Err(e) => {
            let _ = fs::remove_dir_all(&work_dir);
            update_job(&state, app_ref, &job_id, |j| {
                j.status = "failed".to_string();
                j.error = Some(format!("Failed to start yt-dlp: {e}"));
            })
            .await;
            return;
        }
    };

    let stdout = child.stdout.take();
    let stderr = child.stderr.take();

    let stderr_handle = tokio::spawn(async move {
        let mut collected = Vec::new();
        if let Some(err) = stderr {
            let mut reader = BufReader::new(err).lines();
            while let Ok(Some(line)) = reader.next_line().await {
                if !line.trim().is_empty() {
                    collected.push(line);
                }
            }
        }
        collected.join("\n")
    });

    let state_prog = Arc::clone(&state);
    let app_prog = app.clone();
    let job_prog = job_id.clone();

    let stdout_handle = tokio::spawn(async move {
        if let Some(out) = stdout {
            let mut reader = BufReader::new(out).lines();
            let pct_re = Regex::new(r"([0-9]+(?:\.[0-9]+)?)").ok();
            while let Ok(Some(line)) = reader.next_line().await {
                if let Some(rest) = line.strip_prefix("REELO_PROG:") {
                    let parts: Vec<&str> = rest.split('|').collect();
                    let pct_str = parts.first().copied().unwrap_or("").trim();
                    let speed = parts.get(1).map(|s| s.trim().to_string()).filter(|s| !s.is_empty() && s != "NA");
                    let eta = parts.get(2).map(|s| s.trim().to_string()).filter(|s| !s.is_empty() && s != "NA");

                    if let Some(re) = &pct_re {
                        if let Some(cap) = re.captures(pct_str) {
                            if let Ok(pct) = cap[1].parse::<f64>() {
                                let scaled = (10.0 + pct * 0.78).min(88.0) as u8;
                                update_job(&state_prog, app_prog.as_ref(), &job_prog, |j| {
                                    j.progress = scaled;
                                    j.speed = speed.clone();
                                    j.eta = eta.clone();
                                    j.message = Some(format!("Downloading... {pct:.0}%"));
                                })
                                .await;
                            }
                        }
                    }
                } else if line.contains("[ExtractAudio]") || line.contains("[Merger]") {
                    update_job(&state_prog, app_prog.as_ref(), &job_prog, |j| {
                        j.progress = 90;
                        j.message = Some("Converting & muxing with FFmpeg...".to_string());
                    })
                    .await;
                }
            }
        }
    });

    let cancelled = tokio::select! {
        _ = &mut cancel_rx => {
            let _ = child.kill().await;
            true
        }
        status = child.wait() => {
            let _ = stdout_handle.await;
            let stderr_text = stderr_handle.await.unwrap_or_default();
            match status {
                Ok(s) if s.success() => false,
                Ok(s) => {
                    let _ = fs::remove_dir_all(&work_dir);
                    let err_msg = if stderr_text.trim().is_empty() {
                        format!("yt-dlp exited with code {:?}", s.code())
                    } else {
                        stderr_text
                    };
                    update_job(&state, app_ref, &job_id, |j| {
                        j.status = "failed".to_string();
                        j.error = Some(err_msg);
                        j.message = Some("Download failed".to_string());
                    })
                    .await;
                    let mut tokens = state.cancel_tokens.lock().await;
                    tokens.remove(&job_id);
                    return;
                }
                Err(e) => {
                    let _ = fs::remove_dir_all(&work_dir);
                    update_job(&state, app_ref, &job_id, |j| {
                        j.status = "failed".to_string();
                        j.error = Some(format!("Process error: {e}"));
                    })
                    .await;
                    let mut tokens = state.cancel_tokens.lock().await;
                    tokens.remove(&job_id);
                    return;
                }
            }
        }
    };

    {
        let mut tokens = state.cancel_tokens.lock().await;
        tokens.remove(&job_id);
    }

    if cancelled {
        let _ = fs::remove_dir_all(&work_dir);
        update_job(&state, app_ref, &job_id, |j| {
            j.status = "cancelled".to_string();
            j.message = Some("Cancelled".to_string());
        })
        .await;
        return;
    }

    update_job(&state, app_ref, &job_id, |j| {
        j.progress = 93;
        j.message = Some("Finalizing file...".to_string());
    })
    .await;

    let job_id_for_finalize = job_id.clone();
    let finalize_result = tokio::task::spawn_blocking(move || {
        finalize_output(
            &work_dir,
            &download_dir,
            &job_id_for_finalize,
            &info.title,
            &format,
            start_time,
            end_time,
            ffmpeg.as_deref(),
            ffprobe.as_deref(),
        )
    })
    .await
    .map_err(|e| e.to_string())
    .and_then(|r| r);

    match finalize_result {
        Ok((final_path, file_size)) => {
            update_job(&state, app_ref, &job_id, |j| {
                j.status = "completed".to_string();
                j.progress = 100;
                j.speed = None;
                j.eta = None;
                j.file_path = Some(final_path.to_string_lossy().to_string());
                j.file_size_bytes = Some(file_size);
                j.message = Some("Saved locally!".to_string());
            })
            .await;
        }
        Err(e) => {
            update_job(&state, app_ref, &job_id, |j| {
                j.status = "failed".to_string();
                j.error = Some(e);
                j.message = Some("Post-processing failed".to_string());
            })
            .await;
        }
    }
}

#[allow(clippy::too_many_arguments)]
fn finalize_output(
    work_dir: &Path,
    download_dir: &Path,
    job_id: &str,
    title: &str,
    format: &FormatType,
    start_time: Option<f64>,
    end_time: Option<f64>,
    ffmpeg: Option<&Path>,
    ffprobe: Option<&Path>,
) -> Result<(PathBuf, u64), String> {
    let entries: Vec<PathBuf> = fs::read_dir(work_dir)
        .map_err(|e| format!("Failed reading work dir: {e}"))?
        .filter_map(|e| e.ok().map(|x| x.path()))
        .filter(|p| p.is_file())
        .collect();

    if entries.is_empty() {
        let _ = fs::remove_dir_all(work_dir);
        return Err("Downloaded file was not produced by yt-dlp".to_string());
    }

    let safe_stem = sanitize_filename(title);

    if format.is_image() {
        let target_ext = match format {
            FormatType::ImagePng => "png",
            FormatType::ImageJpeg => "jpeg",
            _ => "jpg",
        };
        let image_files: Vec<PathBuf> = entries
            .into_iter()
            .filter(|p| {
                let ext = p
                    .extension()
                    .and_then(|e| e.to_str())
                    .unwrap_or("")
                    .to_lowercase();
                matches!(ext.as_str(), "png" | "jpg" | "jpeg" | "webp")
            })
            .collect();

        if image_files.is_empty() {
            let _ = fs::remove_dir_all(work_dir);
            return Err("No thumbnail/image file found".to_string());
        }

        let final_path = if image_files.len() > 1 {
            let zip_dest = unique_dest_path(download_dir, &safe_stem, "zip");
            let file = fs::File::create(&zip_dest).map_err(|e| e.to_string())?;
            let mut zip = zip::ZipWriter::new(file);
            let options = zip::write::SimpleFileOptions::default();
            for (idx, img) in image_files.iter().enumerate() {
                let ext = img
                    .extension()
                    .and_then(|e| e.to_str())
                    .unwrap_or(target_ext);
                zip.start_file(format!("{safe_stem}_{}.{ext}", idx + 1), options)
                    .map_err(|e| e.to_string())?;
                let bytes = fs::read(img).map_err(|e| e.to_string())?;
                zip.write_all(&bytes).map_err(|e| e.to_string())?;
            }
            zip.finish().map_err(|e| e.to_string())?;
            zip_dest
        } else {
            let src = &image_files[0];
            let ext = src
                .extension()
                .and_then(|e| e.to_str())
                .unwrap_or(target_ext);
            let dest = unique_dest_path(download_dir, &safe_stem, ext);
            move_file(src, &dest)?;
            dest
        };

        let size = fs::metadata(&final_path).map(|m| m.len()).unwrap_or(0);
        let _ = fs::remove_dir_all(work_dir);
        return Ok((final_path, size));
    }

    let expected_ext = if format.is_audio() { "mp3" } else { "mp4" };
    let candidate = work_dir.join(format!("{job_id}.{expected_ext}"));
    let mut media_file = if candidate.is_file() {
        candidate
    } else {
        entries
            .into_iter()
            .find(|p| {
                let ext = p
                    .extension()
                    .and_then(|e| e.to_str())
                    .unwrap_or("")
                    .to_lowercase();
                !matches!(ext.as_str(), "webp" | "jpg" | "jpeg" | "png" | "part" | "ytdl")
            })
            .ok_or_else(|| "Converted media file not found".to_string())?
    };

    if let (Some(s), Some(e), Some(ff)) = (start_time, end_time, ffmpeg) {
        if e > s {
            media_file = precision_trim(&media_file, s, e, ff, ffprobe);
        }
    }

    let final_ext = media_file
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or(expected_ext);
    let dest = unique_dest_path(download_dir, &safe_stem, final_ext);
    move_file(&media_file, &dest)?;
    let size = fs::metadata(&dest).map(|m| m.len()).unwrap_or(0);
    let _ = fs::remove_dir_all(work_dir);
    Ok((dest, size))
}

fn move_file(src: &Path, dest: &Path) -> Result<(), String> {
    if fs::rename(src, dest).is_ok() {
        return Ok(());
    }
    fs::copy(src, dest).map_err(|e| format!("Failed saving file to {}: {e}", dest.display()))?;
    let _ = fs::remove_file(src);
    Ok(())
}

fn precision_trim(
    file_path: &Path,
    start_time: f64,
    end_time: f64,
    ffmpeg: &Path,
    ffprobe: Option<&Path>,
) -> PathBuf {
    let expected_dur = end_time - start_time;
    if let Some(probe) = ffprobe {
        let mut cmd = Command::new(probe);
        cmd.args([
            "-v",
            "error",
            "-show_entries",
            "format=duration",
            "-of",
            "default=noprint_wrappers=1:nokey=1",
        ])
        .arg(file_path);
        apply_no_window_std(&mut cmd);
        if let Ok(out) = cmd.output() {
            if out.status.success() {
                if let Ok(actual_dur) = String::from_utf8_lossy(&out.stdout).trim().parse::<f64>() {
                    if (actual_dur - expected_dur).abs() <= 2.5 {
                        return file_path.to_path_buf();
                    }

                    let ext = file_path.extension().and_then(|e| e.to_str()).unwrap_or("mp4");
                    let temp = file_path.with_file_name(format!("trimmed.{ext}"));
                    let (ss, to) = if start_time < actual_dur {
                        (format!("{start_time:.2}"), format!("{end_time:.2}"))
                    } else {
                        ("0".to_string(), format!("{expected_dur:.2}"))
                    };

                    let mut copy_cmd = Command::new(ffmpeg);
                    copy_cmd
                        .args(["-y", "-ss", &ss, "-to", &to, "-i"])
                        .arg(file_path)
                        .args(["-c", "copy"])
                        .arg(&temp);
                    apply_no_window_std(&mut copy_cmd);
                    if let Ok(res) = copy_cmd.output() {
                        if res.status.success()
                            && temp.is_file()
                            && fs::metadata(&temp).map(|m| m.len() > 0).unwrap_or(false)
                        {
                            let _ = fs::remove_file(file_path);
                            let _ = fs::rename(&temp, file_path);
                            return file_path.to_path_buf();
                        }
                    }

                    let mut reenc = Command::new(ffmpeg);
                    reenc.args(["-y", "-ss", &ss, "-to", &to, "-i"]).arg(file_path);
                    if ext == "mp3" {
                        reenc.args(["-acodec", "libmp3lame", "-q:a", "2"]);
                    } else {
                        reenc.args(["-vcodec", "libx264", "-acodec", "aac"]);
                    }
                    reenc.arg(&temp);
                    apply_no_window_std(&mut reenc);
                    if let Ok(res) = reenc.output() {
                        if res.status.success()
                            && temp.is_file()
                            && fs::metadata(&temp).map(|m| m.len() > 0).unwrap_or(false)
                        {
                            let _ = fs::remove_file(file_path);
                            let _ = fs::rename(&temp, file_path);
                        }
                    }
                }
            }
        }
    }
    file_path.to_path_buf()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_normalize_urls() {
        assert_eq!(
            normalize_url("https://www.youtube.com/shorts/Ir02lSLUmSQ?feature=share"),
            "https://www.youtube.com/watch?v=Ir02lSLUmSQ"
        );
        assert_eq!(
            normalize_url("https://youtube.com/live/Epd-dLqNpbw?si=abc"),
            "https://www.youtube.com/watch?v=Epd-dLqNpbw"
        );
        assert_eq!(
            normalize_url("https://music.youtube.com/watch?v=ArV8krseJ80"),
            "https://www.youtube.com/watch?v=ArV8krseJ80"
        );
    }

    #[test]
    fn test_sanitize_filename() {
        assert_eq!(
            sanitize_filename("Song: Title | Artist? / Test*"),
            "Song Title Artist Test"
        );
        assert_eq!(sanitize_filename("..."), "reelo_download");
    }

    #[test]
    fn test_platform_detectors() {
        assert!(is_youtube("https://youtu.be/ArV8krseJ80"));
        assert!(is_instagram("https://www.instagram.com/reel/abc123/"));
        assert!(!is_instagram("https://www.youtube.com/watch?v=ArV8krseJ80"));
    }
}
