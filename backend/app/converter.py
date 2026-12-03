import os
import sys
import signal
import threading
import random
import gc
import uuid
import time
import asyncio
import ctypes
import subprocess
import json
import yt_dlp
import re
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Dict, Optional
from datetime import datetime
import logging

from .models import FormatType, VideoInfo, JobStatus

logger = logging.getLogger(__name__)

# ── Environment-tunable performance knobs ──────────────────────────────────────
# MAX_WORKERS  — concurrent yt-dlp/ffmpeg jobs.
#   4 = responsive multi-user concurrency with isolated subprocesses releasing RAM immediately.
MAX_WORKERS: int = int(os.getenv("MAX_WORKERS", "4"))

# FFMPEG_THREADS — number of threads ffmpeg uses per conversion.
#   0 = ffmpeg chooses automatically (uses all cores, fastest for long conversions).
#   1-2 = polite on a shared server; slight throughput reduction, much friendlier.
FFMPEG_THREADS: int = int(os.getenv("FFMPEG_THREADS", "2"))

# Optional hard caps (0 = unlimited so long videos/audio never get cut off)
INFO_TIMEOUT_SECONDS: int = int(os.getenv("INFO_TIMEOUT_SECONDS", "0"))
JOB_TIMEOUT_SECONDS: int = int(os.getenv("JOB_TIMEOUT_SECONDS", "0"))


def _release_memory():
    """Force Python to release unused heap memory back to the OS.

    Python's allocator (pymalloc) keeps freed objects in an internal pool
    and never returns them to the OS on its own.  After a large job:
      1. gc.collect() -- frees any reference-cycle garbage
      2. malloc_trim(0) -- tells glibc to return the now-empty pages to the OS
    This is Linux-only (no-op on other platforms) and safe to call anytime.
    """
    gc.collect()
    try:
        ctypes.CDLL('libc.so.6').malloc_trim(0)
    except Exception:
        pass  # Non-Linux (Windows/macOS dev machines) -- silently skip

# Job storage (in production, use Redis or a database)
jobs: Dict[str, JobStatus] = {}

# ── Bounded thread pools ───────────────────────────────────────────────────────
# Keep metadata (/api/info) separate from downloads so active/slow conversions
# never block URL previews, and isolate download execution in a killable worker
# subprocess so a stalled stream or FFmpeg pass cannot exhaust _executor.
_info_executor = ThreadPoolExecutor(max_workers=4, thread_name_prefix="yt-dlp-info")
_executor = ThreadPoolExecutor(max_workers=MAX_WORKERS, thread_name_prefix="yt-dlp")
logger.info(
    f"Thread pools created: max_workers={MAX_WORKERS}, "
    f"ffmpeg_threads={FFMPEG_THREADS}, job_timeout={JOB_TIMEOUT_SECONDS}s"
)


def normalize_youtube_url(url: str) -> str:
    """
    Normalize YouTube URLs to single-video watch URLs and strip Mix/playlist params
    (e.g. ?list=RD..., &index=..., &start_radio=...) so yt-dlp never stalls
    extracting an entire Radio Mix playlist.
    """
    from urllib.parse import urlparse, parse_qs

    url = url.strip()
    shorts_pattern = r'(?:youtube\.com/shorts/)([^&\s?]+)'
    match = re.search(shorts_pattern, url)
    if match:
        video_id = match.group(1)
        protocol = url.split('://')[0] + '://' if url.startswith(('http://', 'https://')) else 'https://'
        return f"{protocol}www.youtube.com/watch?v={video_id}"

    live_pattern = r'(?:youtube\.com/live/)([^&\s?]+)'
    live_match = re.search(live_pattern, url)
    if live_match:
        video_id = live_match.group(1)
        protocol = url.split('://')[0] + '://' if url.startswith(('http://', 'https://')) else 'https://'
        return f"{protocol}www.youtube.com/watch?v={video_id}"

    # Strip playlist/radio params from youtu.be/<id>?list=... or youtube.com/watch?v=<id>&list=...
    parsed = urlparse(url if '://' in url else f'https://{url}')
    host = parsed.netloc.lower()
    if 'youtu.be' in host:
        vid = parsed.path.lstrip('/').split('/')[0]
        if vid:
            return f"{parsed.scheme}://www.youtube.com/watch?v={vid}"
    if 'youtube.com' in host:
        qs = parse_qs(parsed.query)
        if 'v' in qs and qs['v']:
            return f"{parsed.scheme}://www.youtube.com/watch?v={qs['v'][0]}"

    return url


def _is_instagram(url: str) -> bool:
    """Return True if the URL points to Instagram content."""
    return any(domain in url for domain in ('instagram.com', 'instagr.am'))


# ── Instagram anti-detection constants ─────────────────────────────────────────
# A pool of recent, real-world Chrome User-Agent strings.  We pick one at random
# per request so that repeated downloads don't share a single fingerprint.
_CHROME_USER_AGENTS = [
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36',
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
]

# Primary YouTube clients (fast, avoids SABR/PO-token overhead).
# worker.py falls back to extended web/mobile clients only if primary fails.
_YOUTUBE_EXTRACTOR_ARGS = {
    'youtube': {
        'player_client': ['tv_samsung', 'visionos']
    }
}
_YOUTUBE_FALLBACK_EXTRACTOR_ARGS = {
    'youtube': {
        'player_client': ['web_safari', 'web', 'mweb', 'android', 'ios']
    }
}
_YOUTUBE_INFO_EXTRACTOR_ARGS = {
    'youtube': {
        'player_client': ['tv_samsung', 'visionos'],
        'player_skip': ['js'],
    }
}


def _youtube_cookies() -> Optional[str]:
    cookie_path = os.getenv('YOUTUBE_COOKIES_FILE') or os.getenv('COOKIES_FILE')
    if cookie_path and os.path.isfile(cookie_path):
        return cookie_path
    return None


def _ffmpeg_thread_args() -> list:
    """Return FFmpeg -threads argument list if FFMPEG_THREADS is set > 0."""
    if FFMPEG_THREADS > 0:
        return ['-threads', str(FFMPEG_THREADS)]
    return []


class VideoConverter:
    """Handles video downloading and conversion using yt-dlp"""

    def __init__(self, download_dir: str = "./downloads"):
        self.download_dir = Path(download_dir)
        self.download_dir.mkdir(exist_ok=True)

    # ── Instagram-specific option overrides ──────────────────────────────────
    @staticmethod
    def _instagram_overrides() -> dict:
        """Return yt-dlp options that help avoid Instagram's bot detection.

        These are merged on top of the base options and override any
        YouTube-specific settings that would be meaningless or harmful
        for Instagram (e.g. player_client extractor args).
        """
        overrides: dict = {
            # ── Identity ───────────────────────────────────────────────────
            # Instagram fingerprints the default yt-dlp User-Agent and
            # rejects it outright.  A real Chrome UA passes the check.
            'user_agent': random.choice(_CHROME_USER_AGENTS),
            'http_headers': {
                'Referer': 'https://www.instagram.com/',
                'Accept-Language': 'en-US,en;q=0.9',
            },

            # ── Rate-limiting / stealth ────────────────────────────────────
            # Pause between metadata API calls to stay under the anonymous
            # rate-limit window.
            'sleep_requests': 1.5,
            # Random pre-download delay (2-5 s) mimics a human clicking.
            'sleep_interval': 2,
            'max_sleep_interval': 5,

            # ── Reliability ───────────────────────────────────────────────
            # Instagram's CDN intermittently 403s; extra retries usually
            # succeed on a different edge server.
            'extractor_retries': 5,
            'fragment_retries': 10,
            'socket_timeout': 20,

            # ── Remove YouTube-only options ───────────────────────────────
            # geo_bypass / geo_bypass_country are YT-specific and can
            # confuse other extractors; extractor_args with player_client
            # is meaningless for Instagram.
            'geo_bypass': False,
        }

        # Optional cookie file for authenticated downloads -- lets the
        # deployer use a burner account for higher reliability without
        # code changes.
        cookie_path = os.getenv('INSTAGRAM_COOKIES_FILE')
        if cookie_path and os.path.isfile(cookie_path):
            overrides['cookiefile'] = cookie_path
            logger.info('Using Instagram cookie file for authenticated download')

        return overrides

    async def get_video_info(self, url: str) -> VideoInfo:
        """Fetch video metadata without downloading"""
        # Normalize YouTube Shorts URLs
        url = normalize_youtube_url(url)

        instagram = _is_instagram(url)

        ydl_opts = {
            'quiet': True,
            'no_warnings': True,
            'extract_flat': False,
            'noplaylist': True,
            # Don't load/parse format list -- we only need basic metadata
            'skip_download': True,
            # Tight timeout for metadata-only fetch: fail fast and let the
            # caller show an error rather than waiting 20 s per retry.
            'socket_timeout': 10,
            'retries': 1,
            'extractor_retries': 1,
            'ignore_no_formats_error': True,
        }

        if instagram:
            # Apply Instagram-specific anti-detection overrides
            ydl_opts.update(self._instagram_overrides())
            # Remove YouTube-only extractor args (not applicable)
            ydl_opts.pop('extractor_args', None)
        else:
            # YouTube: fast metadata-only extraction (skip slow JS challenge solving)
            ydl_opts['extractor_args'] = _YOUTUBE_INFO_EXTRACTOR_ARGS
            yt_cookie = _youtube_cookies()
            if yt_cookie:
                ydl_opts['cookiefile'] = yt_cookie

        def _fetch():
            with yt_dlp.YoutubeDL(ydl_opts) as ydl:
                info = ydl.extract_info(url, download=False)
                if not info:
                    return None

                # Extract duration if missing (yt-dlp often returns duration=None for Instagram)
                if not info.get('duration'):
                    # 1. Try extracting from Instagram 'efg' parameter in format URLs
                    for fmt in info.get('formats', []):
                        fmt_url = fmt.get('url', '')
                        if 'efg=' in fmt_url:
                            try:
                                import urllib.parse, base64, json
                                qs = urllib.parse.parse_qs(urllib.parse.urlparse(fmt_url).query)
                                if 'efg' in qs:
                                    b64_val = qs['efg'][0]
                                    b64_val += '=' * (-len(b64_val) % 4)
                                    efg_data = json.loads(base64.b64decode(b64_val))
                                    dur = efg_data.get('duration_s') or efg_data.get('duration')
                                    if dur:
                                        info['duration'] = float(dur)
                                        break
                            except Exception:
                                pass

                    # 2. Check individual format duration fields
                    if not info.get('duration'):
                        for fmt in info.get('formats', []):
                            if fmt.get('duration'):
                                info['duration'] = float(fmt['duration'])
                                break

                    # 3. Fast ffprobe probe on format URL if still unresolved
                    if not info.get('duration') and info.get('formats'):
                        for fmt in info['formats']:
                            fmt_url = fmt.get('url')
                            if fmt_url and (fmt.get('ext') == 'mp4' or fmt.get('vcodec') != 'none'):
                                try:
                                    cmd = [
                                        'ffprobe', '-v', 'error',
                                        '-show_entries', 'format=duration',
                                        '-of', 'default=noprint_wrappers=1:nokey=1',
                                        fmt_url
                                    ]
                                    res = subprocess.run(
                                        cmd,
                                        stdin=subprocess.DEVNULL,
                                        stdout=subprocess.PIPE,
                                        stderr=subprocess.PIPE,
                                        text=True,
                                        timeout=3,
                                    )
                                    if res.returncode == 0 and res.stdout.strip():
                                        info['duration'] = float(res.stdout.strip())
                                        break
                                except Exception:
                                    pass

                # Drop the huge 'formats' list immediately -- we only need basic
                # metadata fields and this dict can be 5-10 MB for long videos.
                info.pop('formats', None)
                info.pop('thumbnails', None)
                info.pop('automatic_captions', None)
                info.pop('subtitles', None)
                return info

        try:
            loop = asyncio.get_running_loop()
            coro = loop.run_in_executor(_info_executor, _fetch)
            info = await (
                asyncio.wait_for(coro, timeout=INFO_TIMEOUT_SECONDS)
                if INFO_TIMEOUT_SECONDS > 0
                else coro
            )
            if not info:
                raise ValueError("No video information returned")

            return VideoInfo(
                title=info.get('title', 'Unknown'),
                channel=info.get('uploader', 'Unknown'),
                duration=int(info.get('duration', 0) or 0),
                thumbnail=info.get('thumbnail', ''),
                video_id=info.get('id', '')
            )
        except asyncio.TimeoutError:
            logger.error(f"Timed out fetching video info after {INFO_TIMEOUT_SECONDS}s")
            raise ValueError("Timed out fetching video info. Please try again.")
        except Exception as e:
            logger.error(f"Error fetching video info: {e}")
            raise ValueError(f"Failed to fetch video info: {str(e)}")

    def _get_format_options(
        self,
        format_type: FormatType,
        url: str,
        website_url: str = "http://localhost:7654",
        duration: int = 0,
        job_id: str = "",
        start_time: Optional[float] = None,
        end_time: Optional[float] = None,
    ) -> dict:
        """Get yt-dlp options based on format type and domain.

        Optimisation decisions
        ----------------------
        MP3:
          - 'bestaudio[ext=m4a]/bestaudio/best' prefers an audio-only stream
            so we never download the full video just to strip audio.
          - Thumbnail embedding is skipped for long videos (ffmpeg would need
            to read and rewrite the entire file just to attach an image).
          - 'add_metadata' is set to False at the yt-dlp level; the
            FFmpegMetadata postprocessor below handles it instead, avoiding a
            duplicate ffmpeg pass.

        MP4:
          - 'bestvideo[ext=mp4][height<=N]+bestaudio[ext=m4a]' is tried first.
            When both streams are already in the right container (mp4/m4a),
            the ffmpeg merge uses '-c copy' (stream copy), so it just wraps
            the streams into a new container with zero re-encoding.
          - Falls back progressively to any video+audio, then any single stream.

        FFmpeg threads:
          - 'postprocessor_args' passes '-threads N' to every ffmpeg invocation
            so a single job never monopolises all CPU cores on the host.

        *duration* (seconds) drives I/O optimisations for long videos:
          - Skip thumbnail embedding (saves one full ffmpeg read+write pass)
        """
        # When trimming, effective duration is the trimmed length
        effective_duration = (
            int(end_time - start_time)
            if (start_time is not None and end_time is not None and end_time > start_time)
            else duration
        )

        # Videos longer than 30 minutes are "long": thumbnail embedding on a
        # 3-hour file means ffmpeg reads and rewrites ~8 GB just for a tiny
        # image -- skip it to cut I/O roughly in half.
        LONG_VIDEO_THRESHOLD = 30 * 60  # 30 minutes in seconds
        long_video = effective_duration > LONG_VIDEO_THRESHOLD

        is_youtube = "youtube.com" in url or "youtu.be" in url

        instagram = _is_instagram(url)

        # Build global ffmpeg thread args for all postprocessors
        thread_args = _ffmpeg_thread_args()

        base_opts = {
            # ── Output verbosity ───────────────────────────────────────────
            # Keep quiet=True so yt-dlp doesn't buffer large log strings in
            # memory. Progress is delivered via the progress_hook instead.
            'quiet': True,
            'no_warnings': True,
            'nocolor': True,
            'noplaylist': True,

            # ── Output path ────────────────────────────────────────────────
            # Use the job_id (a plain UUID) as the on-disk filename so we
            # never have to worry about special characters in video titles
            # (|, :, --, etc.) breaking ffmpeg's output file open call.
            # The user-visible filename is set separately in the download
            # route via Content-Disposition, so nothing changes for users.
            'outtmpl': str(self.download_dir / f'{job_id}.%(ext)s'),

            # ── Network / anti-403 ─────────────────────────────────────────
            'force_ipv4': True,
            'nocheckcertificate': True,
            'retries': 2,
            'extractor_retries': 2,
            'fragment_retries': 3,
            'skip_unavailable_fragments': True,
            'socket_timeout': 30,

            # ── Metadata ───────────────────────────────────────────────────
            'add_metadata': True,
            'ignore_no_formats_error': True,
            'postprocessor_args': {
                # Pass -nostdin and thread limit to all ffmpeg invocations so a
                # single conversion never hangs on stdin or monopolises CPU cores.
                'ffmpeg': ['-nostdin', '-metadata', f'comment={website_url}'] + thread_args,
            },
        }

        if instagram:
            # Merge Instagram anti-detection overrides on top of base_opts
            base_opts.update(self._instagram_overrides())
            # Ensure we don't send YouTube-only keys
            base_opts.pop('extractor_args', None)
            base_opts.pop('geo_bypass_country', None)
        else:
            # YouTube-specific options
            base_opts['remote_components'] = ['ejs:github']
            # Fallback to multiple clients to bypass datacenter IP blocks and SABR issues
            base_opts['extractor_args'] = _YOUTUBE_EXTRACTOR_ARGS
            yt_cookie = _youtube_cookies()
            if yt_cookie:
                base_opts['cookiefile'] = yt_cookie

        # Add trimming if requested and valid (applied to audio and video downloads)
        if start_time is not None and end_time is not None and end_time > start_time:
            base_opts['download_ranges'] = yt_dlp.utils.download_range_func([], [[start_time, end_time]])
            base_opts['force_keyframes_at_cuts'] = True

        image_formats = [FormatType.IMAGE_PNG, FormatType.IMAGE_JPG, FormatType.IMAGE_JPEG]
        if format_type in image_formats:
            target_format = 'png' if format_type == FormatType.IMAGE_PNG else 'jpg'
            return {
                **base_opts,
                'skip_download': True,
                'writethumbnail': True,
                'postprocessors': [
                    {
                        'key': 'FFmpegThumbnailsConvertor',
                        'format': target_format,
                    },
                    {
                        'key': 'FFmpegMetadata',
                        'add_metadata': True,
                    }
                ],
            }

        if format_type in [FormatType.MP3, FormatType.MP3_48, FormatType.MP3_64,
                           FormatType.MP3_128, FormatType.MP3_240, FormatType.MP3_320]:
            # Determine bitrate based on format type
            bitrate_map = {
                FormatType.MP3_48: '48',
                FormatType.MP3_64: '64',
                FormatType.MP3_128: '128',
                FormatType.MP3_240: '240',
                FormatType.MP3_320: '320',
            }
            bitrate = bitrate_map.get(format_type, '192')

            # ── Audio-only format selection ────────────────────────────────
            # Prefer a pre-existing audio-only stream so we never download
            # a full video just to strip the audio track.
            # Priority order:
            #   1. m4a audio-only (direct HTTPS) -- best quality, stream-copy friendly
            #   2. any bestaudio (direct HTTPS)  -- opus/webm; ffmpeg transcodes to mp3
            #   3. fallback to any audio/best including HLS
            audio_format = (
                'bestaudio[ext=m4a][protocol!*=m3u8]'
                '/bestaudio[protocol!*=m3u8]'
                '/bestaudio[ext=m4a]'
                '/bestaudio'
                '/best'
            )

            return {
                **base_opts,
                'format': audio_format,
                # Override add_metadata: the FFmpegExtractAudio + FFmpegMetadata
                # postprocessors below handle all tagging; suppressing the
                # top-level flag avoids a duplicate metadata-only ffmpeg pass.
                'add_metadata': False,
                # Only embed thumbnail for short videos -- for long videos the
                # ffmpeg re-write pass costs as much I/O as the download itself.
                'writethumbnail': not long_video,
                'postprocessors': [
                    {
                        'key': 'FFmpegExtractAudio',
                        'preferredcodec': 'mp3',
                        'preferredquality': bitrate,
                    },
                    {
                        'key': 'FFmpegMetadata',
                        'add_metadata': True,
                    },
                    *(
                        [{
                            # EmbedThumbnail removes the standalone image file
                            # after embedding it -- no orphan .webp/.jpg left.
                            'key': 'EmbedThumbnail',
                            'already_have_thumbnail': False,
                        }]
                        if not long_video else []
                    ),
                ],
            }

        # ── Video formats ──────────────────────────────────────────────────
        height_map = {
            FormatType.MP4_360: 360,
            FormatType.MP4_720: 720,
            FormatType.MP4_1080: 1080,
            FormatType.MP4_1440: 1440,
            FormatType.MP4_2160: 2160,
        }
        h = height_map.get(format_type)

        if h:
            # ── Stream-copy-friendly format selection ──────────────────────
            # Prefer direct HTTPS streams (protocol!*=m3u8) over HLS (m3u8_native).
            # Seeking/trimming YouTube's HLS VP9 streams (e.g. itag 614, 616) fails in FFmpeg,
            # which drops the video stream completely and leaves only audio + thumbnail.
            # Direct HTTPS streams (like 137, 248, 399, 700, 701) trim and stream-copy reliably.
            # Falls back progressively to any video+audio, then any single stream.
            fmt = (
                f'bestvideo[ext=mp4][height<={h}][protocol!*=m3u8]+bestaudio[ext=m4a][protocol!*=m3u8]'
                f'/bestvideo[height<={h}][protocol!*=m3u8]+bestaudio[protocol!*=m3u8]'
                f'/bestvideo[ext=mp4][height<={h}]+bestaudio[ext=m4a]'
                f'/bestvideo[height<={h}]+bestaudio'
                f'/best[height<={h}]'
                f'/best'
            )
        else:
            # No height constraint: prefer mp4+m4a with direct HTTPS for stream-copy merge
            fmt = (
                'bestvideo[ext=mp4][protocol!*=m3u8]+bestaudio[ext=m4a][protocol!*=m3u8]'
                '/bestvideo[protocol!*=m3u8]+bestaudio[protocol!*=m3u8]'
                '/bestvideo[ext=mp4]+bestaudio[ext=m4a]'
                '/bestvideo+bestaudio/best'
            ) if is_youtube else 'best'

        return {
            **base_opts,
            'format': fmt,
            'merge_output_format': 'mp4',
            # Skip thumbnail for long videos -- same reason as above.
            'writethumbnail': not long_video,
            'postprocessors': [
                {
                    'key': 'FFmpegMetadata',
                    'add_metadata': True,
                },
                *(
                    [{
                        'key': 'EmbedThumbnail',
                        'already_have_thumbnail': False,
                    }]
                    if not long_video else []
                ),
            ],
        }

    async def convert_video(
        self,
        job_id: str,
        url: str,
        format_type: FormatType,
        website_url: str = "http://localhost:7654",
        prefetched_info: Optional["VideoInfo"] = None,
        start_time: Optional[float] = None,
        end_time: Optional[float] = None,
    ):
        """Download and convert video asynchronously.

        Pass *prefetched_info* to skip a redundant yt-dlp metadata call when
        the caller already validated the URL.
        """
        job_wall_start = time.monotonic()

        try:
            # Normalize YouTube Shorts URLs
            url = normalize_youtube_url(url)

            # Re-use already-fetched info when available to avoid a second
            # network round-trip.
            video_info = prefetched_info or await self.get_video_info(url)
            jobs[job_id].video_title = video_info.title
            jobs[job_id].format = format_type.value

            # Update job status
            jobs[job_id].status = "processing"
            jobs[job_id].message = "Starting download..."
            jobs[job_id].progress = 10

            ydl_opts = self._get_format_options(
                format_type, url, website_url,
                duration=video_info.duration,
                job_id=job_id,
                start_time=start_time,
                end_time=end_time,
            )

            # ── Timing probes ──────────────────────────────────────────────
            # We track when the download phase ends and post-processing begins.
            _t_download_start = time.monotonic()
            _t_download_end: list = []

            def on_worker_event(ev: dict):
                status = ev.get('status')
                if status == 'downloading':
                    jobs[job_id].progress = ev.get('progress', jobs[job_id].progress)
                    jobs[job_id].message = ev.get('message', jobs[job_id].message)
                elif status == 'finished':
                    if not _t_download_end:
                        _t_download_end.append(time.monotonic())
                    jobs[job_id].progress = ev.get('progress', 84)
                    jobs[job_id].message = ev.get('message', "Download complete. Preparing conversion...")
                elif status == 'postprocessing':
                    if not _t_download_end:
                        _t_download_end.append(time.monotonic())
                    jobs[job_id].progress = ev.get('progress', jobs[job_id].progress)
                    jobs[job_id].message = ev.get('message', "Converting...")

            worker_payload = {
                "url": url,
                "format": format_type.value,
                "website_url": website_url,
                "duration": video_info.duration,
                "job_id": job_id,
                "start_time": start_time,
                "end_time": end_time,
                "download_dir": str(self.download_dir),
            }

            # Run the blocking download/ffmpeg work in an isolated child process
            # managed by the bounded thread pool so stalled streams can be killed
            # cleanly after JOB_TIMEOUT_SECONDS without wedging _executor.
            loop = asyncio.get_running_loop()

            is_trim = start_time is not None and end_time is not None and end_time > start_time
            if is_trim:
                clip_dur = int(end_time - start_time)
                jobs[job_id].message = f"Extracting clip ({clip_dur}s) from stream..."
                jobs[job_id].progress = 15

                # Estimate time: YouTube streams audio/video at roughly 1.5x - 2.5x playback speed
                est_seconds = max(6, int(clip_dur / 2.0))

                async def _track_trim_progress():
                    start_t = loop.time()
                    try:
                        while True:
                            await asyncio.sleep(1.0)
                            if jobs[job_id].status != "processing" or jobs[job_id].progress >= 80:
                                break
                            elapsed = loop.time() - start_t
                            # Smoothly advance progress from 15% towards 80%
                            ratio = min(0.95, elapsed / est_seconds)
                            current_prog = min(80, int(15 + ratio * 65))
                            jobs[job_id].progress = current_prog
                            jobs[job_id].message = f"Extracting clip ({clip_dur}s) from stream... {current_prog}%"
                    except asyncio.CancelledError:
                        pass

                prog_task = asyncio.create_task(_track_trim_progress())
                try:
                    await loop.run_in_executor(
                        _executor, self._run_worker_subprocess, worker_payload, on_worker_event
                    )
                finally:
                    prog_task.cancel()
            else:
                await loop.run_in_executor(
                    _executor, self._run_worker_subprocess, worker_payload, on_worker_event
                )

            # Record timing: download vs post-processing
            t_after_download = time.monotonic()
            dl_end = _t_download_end[0] if _t_download_end else t_after_download
            jobs[job_id].download_time = round(dl_end - _t_download_start, 2)
            jobs[job_id].processing_time = round(t_after_download - dl_end, 2)

            # Find the file yt-dlp wrote -- it's named {job_id}.{ext}
            if format_type in [FormatType.IMAGE_PNG, FormatType.IMAGE_JPG, FormatType.IMAGE_JPEG]:
                # Find all files belonging to this job
                job_files = [
                    f for f in self.download_dir.iterdir()
                    if f.is_file() and f.name.startswith(job_id) and f.suffix != '.zip'
                ]
                if not job_files:
                    raise Exception("Downloaded files not found")

                target_ext = '.png' if format_type == FormatType.IMAGE_PNG else '.jpeg' if format_type == FormatType.IMAGE_JPEG else '.jpg'

                # Convert any images to the requested format using PIL if they don't match
                from PIL import Image

                converted_files = []
                for f in job_files:
                    if f.suffix != target_ext:
                        new_path = f.with_suffix(target_ext)
                        try:
                            img = Image.open(f)
                            # Convert RGBA to RGB before saving as JPEG/JPG
                            if target_ext in ['.jpg', '.jpeg'] and img.mode in ('RGBA', 'P'):
                                img = img.convert('RGB')
                            img.save(new_path, format="PNG" if target_ext == '.png' else "JPEG")
                            f.unlink()
                            converted_files.append(new_path)
                        except Exception as convert_e:
                            logger.error(f"Failed to convert image {f}: {convert_e}")
                            converted_files.append(f)
                    else:
                        converted_files.append(f)

                job_files = converted_files

                if len(job_files) > 1:
                    import zipfile
                    zip_path = self.download_dir / f"{job_id}.zip"
                    with zipfile.ZipFile(zip_path, 'w') as zipf:
                        for i, f in enumerate(job_files):
                            if f != zip_path:
                                zipf.write(f, f"file_{i+1}{f.suffix}")
                                f.unlink()
                    file_path = zip_path
                else:
                    file_path = job_files[0]
            else:
                expected_ext = '.mp3' if 'mp3' in format_type.value else '.mp4'
                file_path = self._find_downloaded_file(job_id, expected_ext)

                if not file_path:
                    raise Exception("Downloaded file not found")

                # Clean up any leftover thumbnail files
                self._cleanup_thumbnails(job_id)

                # Ensure trimmed length is verified and exact
                if start_time is not None and end_time is not None and end_time > start_time:
                    file_path = self._verify_and_trim_media(file_path, start_time, end_time)

                if expected_ext == '.mp4':
                    # Verify that the downloaded file contains an actual video stream
                    if not self._verify_video_stream(file_path):
                        raise Exception("Downloaded video file is missing the video track (only audio was received)")

            # Record output file size
            try:
                jobs[job_id].file_size_bytes = file_path.stat().st_size
            except Exception:
                pass

            # Update job with completion
            jobs[job_id].status = "completed"
            jobs[job_id].progress = 100
            jobs[job_id].message = "Conversion complete!"
            jobs[job_id].file_path = str(file_path)
            jobs[job_id].total_time = round(time.monotonic() - job_wall_start, 2)

            logger.info(
                f"Job {job_id} completed | "
                f"format={format_type.value} "
                f"dl={jobs[job_id].download_time}s "
                f"proc={jobs[job_id].processing_time}s "
                f"total={jobs[job_id].total_time}s "
                f"size={jobs[job_id].file_size_bytes}B"
            )

        except Exception as e:
            logger.error(f"Job {job_id} failed: {e}")
            jobs[job_id].status = "failed"
            jobs[job_id].error = str(e)
            jobs[job_id].total_time = round(time.monotonic() - job_wall_start, 2)

            # ── Immediate cleanup on failure ───────────────────────────────
            # Remove any partial files left by yt-dlp/ffmpeg so they don't
            # consume disk space until the next scheduled cleanup run.
            self._cleanup_job_files(job_id)

        finally:
            # Always release memory after a job ends (success or failure).
            # This returns the heap pages used by yt-dlp's info dicts and
            # ffmpeg buffers back to the OS so the container RAM drops back
            # to its idle baseline.
            _release_memory()
            logger.debug(f"Memory released after job {job_id}")

    def _verify_video_stream(self, file_path: Path) -> bool:
        """Check if the media file has at least one real video stream (excluding attached_pic)."""
        try:
            cmd = [
                "ffprobe", "-v", "error",
                "-show_streams",
                "-of", "json",
                str(file_path)
            ]
            res = subprocess.run(
                cmd,
                stdin=subprocess.DEVNULL,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                text=True,
                timeout=10,
            )
            if res.returncode == 0:
                data = json.loads(res.stdout)
                for stream in data.get("streams", []):
                    if stream.get("codec_type") == "video":
                        disp = stream.get("disposition", {})
                        if disp.get("attached_pic") != 1:
                            return True
            return False
        except Exception as e:
            logger.warning(f"Failed to probe video stream: {e}")
            return True

    def _verify_and_trim_media(self, file_path: Path, start_time: float, end_time: float) -> Path:
        """Ensure the downloaded media file has the exact trimmed duration using FFmpeg if needed.

        Strategy:
          1. Probe actual duration with ffprobe.
          2. If within 2 s of the expected duration, trust yt-dlp's output
             and skip the extra ffmpeg pass entirely.
          3. Otherwise try a stream-copy trim first (-c copy) -- zero quality
             loss and typically 10-50x faster than re-encoding.
          4. Fall back to re-encode only if stream-copy produces an empty or
             corrupt file (can happen at non-keyframe boundaries for MP3).
        """
        try:
            probe_cmd = [
                "ffprobe", "-v", "error",
                "-show_entries", "format=duration",
                "-of", "default=noprint_wrappers=1:nokey=1",
                str(file_path)
            ]
            result = subprocess.run(
                probe_cmd,
                stdin=subprocess.DEVNULL,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                text=True,
                timeout=10,
            )
            if result.returncode == 0 and result.stdout.strip():
                actual_duration = float(result.stdout.strip())
                expected_duration = end_time - start_time

                if actual_duration <= expected_duration + 2.0:
                    # Duration is acceptable -- skip the extra pass entirely.
                    logger.debug(
                        f"Trim verification OK: actual={actual_duration:.1f}s "
                        f"expected={expected_duration:.1f}s -- skipping extra ffmpeg pass"
                    )
                    return file_path

                logger.info(
                    f"File duration ({actual_duration:.1f}s) exceeds trim target "
                    f"({expected_duration:.1f}s). Applying precision trim."
                )
                temp_output = file_path.with_name(f"{file_path.stem}_trimmed{file_path.suffix}")
                thread_args = _ffmpeg_thread_args()

                # If start_time >= actual_duration, the file was already range-downloaded starting near 0,
                # so the clip starts at offset 0 up to expected_duration.
                # Otherwise, the file is a full download, so seek to start_time.
                if start_time < actual_duration:
                    trim_ss = str(start_time)
                    trim_to = str(end_time)
                else:
                    trim_ss = "0"
                    trim_to = str(expected_duration)

                # ── Attempt 1: stream copy (fast, lossless) ────────────────
                ffmpeg_cmd = [
                    "ffmpeg", "-y",
                    "-ss", trim_ss,
                    "-to", trim_to,
                    "-i", str(file_path),
                    "-c", "copy",
                ] + thread_args + [str(temp_output)]

                trim_res = subprocess.run(
                    ffmpeg_cmd,
                    stdin=subprocess.DEVNULL,
                    stdout=subprocess.PIPE,
                    stderr=subprocess.PIPE,
                )
                if trim_res.returncode == 0 and temp_output.exists() and temp_output.stat().st_size > 0:
                    file_path.unlink()
                    temp_output.rename(file_path)
                    logger.info("Precision trim (stream copy) applied successfully.")
                    return file_path

                # ── Attempt 2: re-encode (slower, always works) ────────────
                logger.warning(
                    "Stream-copy trim produced empty/corrupt output; falling back to re-encode."
                )
                if temp_output.exists():
                    temp_output.unlink()

                if file_path.suffix == ".mp3":
                    reencode_cmd = [
                        "ffmpeg", "-y",
                        "-ss", trim_ss,
                        "-to", trim_to,
                        "-i", str(file_path),
                        "-acodec", "libmp3lame",
                        "-q:a", "2",
                    ] + thread_args + [str(temp_output)]
                else:
                    reencode_cmd = [
                        "ffmpeg", "-y",
                        "-ss", trim_ss,
                        "-to", trim_to,
                        "-i", str(file_path),
                        "-vcodec", "libx264",
                        "-acodec", "aac",
                    ] + thread_args + [str(temp_output)]

                reencode_res = subprocess.run(
                    reencode_cmd,
                    stdin=subprocess.DEVNULL,
                    stdout=subprocess.PIPE,
                    stderr=subprocess.PIPE,
                )
                if reencode_res.returncode == 0 and temp_output.exists() and temp_output.stat().st_size > 0:
                    file_path.unlink()
                    temp_output.rename(file_path)
                    logger.info("Precision trim (re-encode) applied successfully.")
        except Exception as e:
            logger.warning(f"Precision trim verification error: {e}")
        return file_path

    def _run_worker_subprocess(self, payload: dict, on_event):
        """Run a single yt-dlp download/conversion in an isolated child process.

        Enforces JOB_TIMEOUT_SECONDS and kills the whole process group on timeout
        so a hung network socket, JS runtime, or FFmpeg process can never wedge
        the thread pool across requests.
        """
        backend_root = str(Path(__file__).resolve().parent.parent)
        popen_kwargs = {
            "cwd": backend_root,
            "stdin": subprocess.PIPE,
            "stdout": subprocess.PIPE,
            "stderr": subprocess.PIPE,
            "text": True,
            "encoding": "utf-8",
            "errors": "replace",
            "bufsize": 1,
        }
        if os.name != "nt":
            popen_kwargs["start_new_session"] = True

        proc = subprocess.Popen([sys.executable, "-m", "app.worker"], **popen_kwargs)

        timed_out = threading.Event()

        def _kill_on_timeout():
            timed_out.set()
            logger.error(f"Job {payload.get('job_id')} timed out after {JOB_TIMEOUT_SECONDS}s; killing worker")
            try:
                if os.name != "nt":
                    os.killpg(proc.pid, signal.SIGKILL)
                else:
                    proc.kill()
            except Exception:
                pass

        timer = None
        if JOB_TIMEOUT_SECONDS > 0:
            timer = threading.Timer(JOB_TIMEOUT_SECONDS, _kill_on_timeout)
            timer.daemon = True
            timer.start()

        stderr_lines = []

        def _drain_stderr():
            if proc.stderr:
                for line in proc.stderr:
                    stripped = line.strip()
                    if stripped:
                        stderr_lines.append(stripped)

        stderr_thread = threading.Thread(target=_drain_stderr, daemon=True)
        stderr_thread.start()

        try:
            if proc.stdin:
                proc.stdin.write(json.dumps(payload))
                proc.stdin.close()

            if proc.stdout:
                for line in iter(proc.stdout.readline, ""):
                    if line.startswith("REELO_EVT:"):
                        try:
                            on_event(json.loads(line[10:].strip()))
                        except Exception:
                            pass

            proc.wait()
            stderr_thread.join(timeout=2)
        finally:
            if timer is not None:
                timer.cancel()

        if timed_out.is_set():
            raise TimeoutError(f"Conversion timed out after {JOB_TIMEOUT_SECONDS}s")
        if proc.returncode != 0:
            err_msg = "\n".join(stderr_lines[-5:]).strip() or f"Worker exited with code {proc.returncode}"
            raise RuntimeError(err_msg)

    def _download_video(self, url: str, ydl_opts: dict):
        """Synchronous download function -- runs inside the thread pool."""
        with yt_dlp.YoutubeDL(ydl_opts) as ydl:
            ydl.download([url])

    def _cleanup_thumbnails(self, job_id: str):
        """Delete any leftover thumbnail image files for this job.

        yt-dlp should remove them via EmbedThumbnail, but if ffmpeg fails to
        embed the .webp / .jpg file stays behind.
        """
        if not self.download_dir.exists():
            return
        for ext in ('.webp', '.jpg', '.jpeg', '.png'):
            candidate = self.download_dir / f"{job_id}{ext}"
            if candidate.exists():
                try:
                    candidate.unlink()
                    logger.debug(f"Removed leftover thumbnail: {candidate.name}")
                except Exception as e:
                    logger.warning(f"Could not remove thumbnail {candidate}: {e}")

    def _cleanup_job_files(self, job_id: str):
        """Remove ALL files belonging to a job -- called on failure to free disk immediately.

        Scans the download directory for any file whose stem matches the job UUID
        (e.g. {job_id}.mp4, {job_id}.webp, {job_id}.part, {job_id}.ytdl, ...).
        """
        if not self.download_dir.exists():
            return
        removed = 0
        for f in list(self.download_dir.iterdir()):
            if f.is_file() and f.stem == job_id:
                try:
                    f.unlink()
                    removed += 1
                    logger.debug(f"Removed partial file on failure: {f.name}")
                except Exception as e:
                    logger.warning(f"Could not remove partial file {f}: {e}")
        if removed:
            logger.info(f"Cleaned up {removed} partial file(s) for failed job {job_id}")

    def _find_downloaded_file(self, job_id: str, expected_ext: str) -> Optional[Path]:
        """Find the file yt-dlp wrote for this job (named {job_id}.{ext})."""
        # Direct match first
        candidate = self.download_dir / f"{job_id}{expected_ext}"
        if candidate.exists():
            logger.info(f"Found downloaded file: {candidate.name}")
            return candidate

        # Fallback: scan directory in case extension differs slightly
        for file in self.download_dir.iterdir():
            if file.is_file() and file.stem == job_id:
                logger.info(f"Found downloaded file (fallback): {file.name}")
                return file

        logger.warning(f"No file found for job {job_id} with extension {expected_ext}")
        return None

    def get_file_path(self, job_id: str) -> Optional[Path]:
        """Get the file path for a completed job"""
        job = jobs.get(job_id)
        if job and job.status == "completed" and hasattr(job, 'file_path'):
            return Path(job.file_path)
        return None


# Global converter instance
converter = VideoConverter()


def create_job(
    url: str,
    format_type: FormatType,
    start_time: Optional[float] = None,
    end_time: Optional[float] = None,
) -> str:
    """Create a new conversion job"""
    job_id = str(uuid.uuid4())
    jobs[job_id] = JobStatus(
        job_id=job_id,
        status="pending",
        progress=0,
        message="Job created",
        format=format_type.value,
        created_at=datetime.utcnow().isoformat(),
        trim_start=start_time,
        trim_end=end_time,
    )
    return job_id


def get_job_status(job_id: str) -> Optional[JobStatus]:
    """Get the status of a job"""
    return jobs.get(job_id)
