use crate::models::ToolStatus;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::process::Command;
use tauri::{AppHandle, Emitter, Manager};

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

#[cfg(target_os = "windows")]
pub const CREATE_NO_WINDOW: u32 = 0x08000000;

pub fn local_bin_dir() -> PathBuf {
    let base = dirs::data_local_dir().unwrap_or_else(|| PathBuf::from("."));
    let dir = base.join("Reelo").join("bin");
    let _ = fs::create_dir_all(&dir);
    dir
}

pub fn apply_no_window_std(cmd: &mut Command) -> &mut Command {
    #[cfg(target_os = "windows")]
    {
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd
}

pub fn apply_no_window_tokio(cmd: &mut tokio::process::Command) -> &mut tokio::process::Command {
    #[cfg(target_os = "windows")]
    {
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd
}

fn candidate_names(base: &str) -> Vec<String> {
    if cfg!(target_os = "windows") {
        vec![format!("{base}.exe"), base.to_string()]
    } else {
        vec![base.to_string()]
    }
}

pub fn resolve_tool(name: &str, app: Option<&AppHandle>) -> Option<PathBuf> {
    let candidates = candidate_names(name);

    // 1. User-managed / auto-updated bin directory (%LOCALAPPDATA%\Reelo\bin)
    let local_bin = local_bin_dir();
    for c in &candidates {
        let p = local_bin.join(c);
        if p.is_file() {
            return Some(p);
        }
    }

    // 2. Bundled Tauri resource directory (bin/)
    if let Some(handle) = app {
        if let Ok(res_dir) = handle.path().resource_dir() {
            for c in &candidates {
                let p = res_dir.join("bin").join(c);
                if p.is_file() {
                    return Some(p);
                }
            }
        }
    }

    // 3. Executable sibling bin/ directory
    if let Ok(exe) = std::env::current_exe() {
        if let Some(parent) = exe.parent() {
            for c in &candidates {
                let p = parent.join("bin").join(c);
                if p.is_file() {
                    return Some(p);
                }
            }
        }
    }

    // 4. Deno default home install (%USERPROFILE%\.deno\bin\deno.exe)
    if name == "deno" {
        if let Some(home) = dirs::home_dir() {
            for c in &candidates {
                let p = home.join(".deno").join("bin").join(c);
                if p.is_file() {
                    return Some(p);
                }
            }
        }
    }

    // 5. System PATH
    if let Ok(path_var) = std::env::var("PATH") {
        for dir in std::env::split_paths(&path_var) {
            for c in &candidates {
                let p = dir.join(c);
                if p.is_file() {
                    return Some(p);
                }
            }
        }
    }

    None
}

pub fn yt_dlp_supports_flag(yt_dlp_path: &Path, flag: &str) -> bool {
    let mut cmd = Command::new(yt_dlp_path);
    cmd.arg("--help");
    apply_no_window_std(&mut cmd);
    if let Ok(out) = cmd.output() {
        let stdout = String::from_utf8_lossy(&out.stdout);
        return stdout.contains(flag);
    }
    false
}

fn read_tool_version(path: &Path, args: &[&str]) -> Option<String> {
    let mut cmd = Command::new(path);
    cmd.args(args);
    apply_no_window_std(&mut cmd);
    let out = cmd.output().ok()?;
    if !out.status.success() {
        return None;
    }
    let text = String::from_utf8_lossy(&out.stdout);
    let first_line = text.lines().next()?.trim().to_string();
    if first_line.is_empty() {
        None
    } else {
        Some(first_line)
    }
}

pub fn get_tool_status(app: Option<&AppHandle>) -> ToolStatus {
    let yt_dlp_path = resolve_tool("yt-dlp", app);
    let ffmpeg_path = resolve_tool("ffmpeg", app);
    let ffprobe_path = resolve_tool("ffprobe", app);
    let deno_path = resolve_tool("deno", app);

    let yt_dlp_version = yt_dlp_path
        .as_deref()
        .and_then(|p| read_tool_version(p, &["--version"]));
    let ffmpeg_version = ffmpeg_path
        .as_deref()
        .and_then(|p| read_tool_version(p, &["-version"]))
        .map(|line| {
            line.strip_prefix("ffmpeg version ")
                .unwrap_or(&line)
                .split_whitespace()
                .next()
                .unwrap_or(&line)
                .to_string()
        });

    let ready = yt_dlp_path.is_some() && ffmpeg_path.is_some();

    ToolStatus {
        yt_dlp_path: yt_dlp_path.map(|p| p.to_string_lossy().to_string()),
        yt_dlp_version,
        ffmpeg_path: ffmpeg_path.map(|p| p.to_string_lossy().to_string()),
        ffmpeg_version,
        ffprobe_path: ffprobe_path.map(|p| p.to_string_lossy().to_string()),
        deno_path: deno_path.map(|p| p.to_string_lossy().to_string()),
        ready,
        local_bin_dir: local_bin_dir().to_string_lossy().to_string(),
    }
}

pub async fn install_or_update_yt_dlp(app: &AppHandle) -> Result<String, String> {
    let _ = app.emit("tools-progress", "Downloading latest yt-dlp...");
    let target_name = if cfg!(target_os = "windows") {
        "yt-dlp.exe"
    } else {
        "yt-dlp"
    };
    let url = format!(
        "https://github.com/yt-dlp/yt-dlp/releases/latest/download/{target_name}"
    );

    let client = reqwest::Client::builder()
        .user_agent("Reelo-Desktop/1.0")
        .build()
        .map_err(|e| e.to_string())?;

    let resp = client.get(&url).send().await.map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Err(format!("Failed to download yt-dlp: HTTP {}", resp.status()));
    }

    let bytes = resp.bytes().await.map_err(|e| e.to_string())?;
    let dest = local_bin_dir().join(target_name);
    let tmp = local_bin_dir().join(format!("{target_name}.tmp"));

    fs::write(&tmp, &bytes).map_err(|e| format!("Write failed: {e}"))?;
    if dest.exists() {
        let _ = fs::remove_file(&dest);
    }
    fs::rename(&tmp, &dest).map_err(|e| format!("Rename failed: {e}"))?;

    let ver = read_tool_version(&dest, &["--version"]).unwrap_or_else(|| "installed".to_string());
    let _ = app.emit("tools-progress", format!("yt-dlp updated ({ver})"));
    Ok(ver)
}

pub async fn install_ffmpeg(app: &AppHandle) -> Result<String, String> {
    if !cfg!(target_os = "windows") {
        return Err("Automatic FFmpeg install is only supported on Windows".to_string());
    }

    let _ = app.emit(
        "tools-progress",
        "Downloading FFmpeg essentials (~30 MB)...",
    );
    let url = "https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip";

    let client = reqwest::Client::builder()
        .user_agent("Reelo-Desktop/1.0")
        .build()
        .map_err(|e| e.to_string())?;

    let resp = client.get(url).send().await.map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Err(format!("Failed to download FFmpeg: HTTP {}", resp.status()));
    }

    let bytes = resp.bytes().await.map_err(|e| e.to_string())?;
    let _ = app.emit("tools-progress", "Extracting ffmpeg.exe & ffprobe.exe...");

    let bin_dir = local_bin_dir();
    tokio::task::spawn_blocking(move || -> Result<(), String> {
        let cursor = io::Cursor::new(bytes);
        let mut archive = zip::ZipArchive::new(cursor).map_err(|e| e.to_string())?;

        let mut extracted_ffmpeg = false;
        for i in 0..archive.len() {
            let mut file = archive.by_index(i).map_err(|e| e.to_string())?;
            let name = file.name().to_string();
            if name.ends_with("/bin/ffmpeg.exe") || name.ends_with("/bin/ffprobe.exe") {
                let filename = Path::new(&name)
                    .file_name()
                    .ok_or_else(|| "Invalid zip entry".to_string())?;
                let out_path = bin_dir.join(filename);
                let mut out_file = fs::File::create(&out_path).map_err(|e| e.to_string())?;
                io::copy(&mut file, &mut out_file).map_err(|e| e.to_string())?;
                if filename == "ffmpeg.exe" {
                    extracted_ffmpeg = true;
                }
            }
        }

        if !extracted_ffmpeg {
            return Err("ffmpeg.exe was not found in downloaded archive".to_string());
        }
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())??;

    let _ = app.emit("tools-progress", "FFmpeg installed successfully");
    Ok("installed".to_string())
}
