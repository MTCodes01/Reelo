from pydantic import BaseModel, Field, HttpUrl
from typing import Optional
from enum import Enum


class FormatType(str, Enum):
    """Supported conversion formats"""
    MP3 = "mp3"
    MP3_48 = "mp3-48"
    MP3_64 = "mp3-64"
    MP3_128 = "mp3-128"
    MP3_240 = "mp3-240"
    MP3_320 = "mp3-320"
    MP4_360 = "mp4-360"
    MP4_720 = "mp4-720"
    MP4_1080 = "mp4-1080"
    MP4_1440 = "mp4-1440"
    MP4_2160 = "mp4-2160"
    IMAGE_PNG = "image-png"
    IMAGE_JPG = "image-jpg"
    IMAGE_JPEG = "image-jpeg"


class VideoInfo(BaseModel):
    """Video metadata response"""
    title: str
    channel: str
    duration: float  # in seconds
    thumbnail: str
    video_id: str


class ConvertRequest(BaseModel):
    """Request model for video conversion"""
    url: str = Field(..., description="YouTube video URL")
    format: FormatType = Field(..., description="Output format")
    start_time: Optional[float] = Field(None, description="Trim start time in seconds")
    end_time: Optional[float] = Field(None, description="Trim end time in seconds")
    video_info: Optional[VideoInfo] = Field(None, description="Optional prefetched metadata")

    class Config:
        json_schema_extra = {
            "example": {
                "url": "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
                "format": "mp3",
                "start_time": 10.0,
                "end_time": 45.0
            }
        }


class JobStatus(BaseModel):
    """Conversion job status"""
    job_id: str
    status: str  # 'pending', 'processing', 'completed', 'failed'
    progress: int = 0  # 0-100
    message: Optional[str] = None
    error: Optional[str] = None
    file_path: Optional[str] = None  # Path to downloaded file when completed
    video_title: Optional[str] = None  # Video title for better filename
    format: Optional[str] = None  # Requested format (mp3, mp4-360, etc.)
    created_at: Optional[str] = None  # ISO timestamp — used by cleanup to evict stale records
    trim_start: Optional[float] = None
    trim_end: Optional[float] = None
    # ── Performance metrics (populated by converter) ───────────────────────────
    download_time: Optional[float] = None   # seconds spent in yt-dlp download
    processing_time: Optional[float] = None # seconds spent in ffmpeg post-processing
    total_time: Optional[float] = None      # wall-clock seconds from start to completion
    file_size_bytes: Optional[int] = None   # final output file size in bytes


class ConversionResponse(BaseModel):
    """Response after starting conversion"""
    job_id: str
    message: str = "Conversion started"


class ErrorResponse(BaseModel):
    """Error response model"""
    detail: str
    error_code: Optional[str] = None
