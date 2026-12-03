"""Isolated subprocess worker for running a single yt-dlp + FFmpeg job.

Running each download inside a short-lived child process guarantees:
  1. Hung network/FFmpeg/JS-runtime calls can be killed cleanly by the parent
     without permanently wedging the bounded ThreadPoolExecutor.
  2. All yt-dlp/FFmpeg heap memory is returned to the OS immediately on exit.
  3. No stale in-process yt-dlp state leaks between jobs.
"""

import json
import re
import sys
import yt_dlp

from .converter import VideoConverter
from .models import FormatType

_ANSI_RE = re.compile(r"\x1b\[[0-9;]*m")


def _clean(text: str) -> str:
    return _ANSI_RE.sub("", text or "").strip()


def _emit(event: dict) -> None:
    print("REELO_EVT:" + json.dumps(event), flush=True)


def main() -> int:
    try:
        payload = json.load(sys.stdin)
    except Exception as exc:
        print(f"Invalid worker payload: {exc}", file=sys.stderr, flush=True)
        return 2

    url: str = payload["url"]
    format_type = FormatType(payload["format"])
    website_url: str = payload.get("website_url", "http://localhost:7654")
    duration: int = int(payload.get("duration", 0) or 0)
    job_id: str = payload["job_id"]
    start_time = payload.get("start_time")
    end_time = payload.get("end_time")
    download_dir: str = payload.get("download_dir", "./downloads")

    converter = VideoConverter(download_dir=download_dir)
    ydl_opts = converter._get_format_options(
        format_type=format_type,
        url=url,
        website_url=website_url,
        duration=duration,
        job_id=job_id,
        start_time=start_time,
        end_time=end_time,
    )

    def progress_hook(d: dict) -> None:
        status = d.get("status")
        if status == "downloading":
            pct_val = None
            downloaded = d.get("downloaded_bytes")
            total = d.get("total_bytes") or d.get("total_bytes_estimate")
            if isinstance(downloaded, (int, float)) and isinstance(total, (int, float)) and total > 0:
                pct_val = min(100.0, max(0.0, (downloaded / total) * 100.0))
            else:
                percent_str = _clean(d.get("_percent_str", ""))
                match = re.search(r"([0-9]+(?:\.[0-9]+)?)", percent_str)
                if match:
                    pct_val = float(match.group(1))

            if pct_val is not None:
                progress = max(12, min(int(12 + pct_val * 0.70), 82))
                speed = _clean(d.get("_speed_str", ""))
                eta = _clean(d.get("_eta_str", ""))
                extras = []
                if speed and speed != "Unknown B/s" and speed != "N/A":
                    extras.append(speed)
                if eta and eta != "Unknown" and eta != "N/A":
                    extras.append(f"ETA {eta}")
                suffix = f" ({', '.join(extras)})" if extras else ""
                _emit({
                    "status": "downloading",
                    "progress": progress,
                    "message": f"Downloading... {pct_val:.1f}%{suffix}",
                })
        elif status == "finished":
            _emit({
                "status": "finished",
                "progress": 84,
                "message": "Download complete. Preparing conversion...",
            })

    def postprocessor_hook(d: dict) -> None:
        if d.get("status") != "started":
            return
        pp = d.get("postprocessor", "")
        if "ExtractAudio" in pp:
            _emit({"status": "postprocessing", "progress": 88, "message": "Converting audio to MP3..."})
        elif "Merger" in pp:
            _emit({"status": "postprocessing", "progress": 88, "message": "Merging video & audio streams..."})
        elif "ThumbnailsConvertor" in pp:
            _emit({"status": "postprocessing", "progress": 90, "message": "Converting image format..."})
        elif "Metadata" in pp:
            _emit({"status": "postprocessing", "progress": 94, "message": "Writing metadata..."})
        elif "EmbedThumbnail" in pp:
            _emit({"status": "postprocessing", "progress": 97, "message": "Embedding cover thumbnail..."})
        else:
            _emit({"status": "postprocessing", "progress": 90, "message": "Converting..."})

    ydl_opts["progress_hooks"] = [progress_hook]
    ydl_opts["postprocessor_hooks"] = [postprocessor_hook]

    _emit({"status": "downloading", "progress": 10, "message": "Resolving media streams..."})

    try:
        with yt_dlp.YoutubeDL(ydl_opts) as ydl:
            ydl.download([url])
        return 0
    except Exception as exc:
        # If fast YouTube clients (tv_samsung, visionos) fail, retry once with
        # extended web/mobile fallback clients before giving up.
        if "instagram.com" not in url and "instagr.am" not in url:
            try:
                from .converter import _YOUTUBE_FALLBACK_EXTRACTOR_ARGS
                _emit({"status": "downloading", "progress": 10, "message": "Retrying with fallback stream clients..."})
                fallback_opts = {**ydl_opts, "extractor_args": _YOUTUBE_FALLBACK_EXTRACTOR_ARGS}
                with yt_dlp.YoutubeDL(fallback_opts) as ydl:
                    ydl.download([url])
                return 0
            except Exception as fallback_exc:
                print(str(fallback_exc), file=sys.stderr, flush=True)
                return 1
        print(str(exc), file=sys.stderr, flush=True)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
