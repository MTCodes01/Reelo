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
            percent_str = d.get("_percent_str", "0%")
            match = re.search(r"([0-9.]+)", percent_str)
            if match:
                clean_percent = match.group(1)
                progress = min(int(float(clean_percent) * 0.8), 80)
                _emit({
                    "status": "downloading",
                    "progress": progress,
                    "message": f"Downloading... {clean_percent}%",
                })
        elif status == "finished":
            _emit({
                "status": "finished",
                "progress": 85,
                "message": "Processing...",
            })

    ydl_opts["progress_hooks"] = [progress_hook]

    try:
        with yt_dlp.YoutubeDL(ydl_opts) as ydl:
            ydl.download([url])
        return 0
    except Exception as exc:
        print(str(exc), file=sys.stderr, flush=True)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
