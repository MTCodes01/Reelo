Optional bundled binaries directory for Reelo Desktop Windows installers.
In CI release builds (GitHub Actions), yt-dlp.exe, ffmpeg.exe, ffprobe.exe, and deno.exe
are placed here so the shipped installer works offline/out-of-the-box without Python.
At runtime, Reelo checks %LOCALAPPDATA%\Reelo\bin, then this bundled directory, then system PATH.
