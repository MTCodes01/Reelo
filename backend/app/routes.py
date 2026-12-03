from fastapi import APIRouter, HTTPException, BackgroundTasks, Request
from fastapi.responses import FileResponse
import logging

from .models import ConvertRequest, VideoInfo, JobStatus, ConversionResponse, ErrorResponse
from .converter import converter, create_job, get_job_status

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api", tags=["converter"])

@router.get("/version")
async def version():
    return {"message": "v1.0.0"}

@router.get("/info", response_model=VideoInfo)
async def get_video_info(url: str):
    """
    Get video metadata without downloading
    
    - **url**: YouTube video URL
    """
    try:
        info = await converter.get_video_info(url)
        return info
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        logger.error(f"Error getting video info: {e}")
        raise HTTPException(status_code=500, detail="Failed to fetch video information")


@router.post("/convert", response_model=ConversionResponse)
async def convert_video(request: ConvertRequest, background_tasks: BackgroundTasks, req: Request):
    """
    Start video conversion
    
    - **url**: YouTube video URL
    - **format**: Output format (mp3, mp4-360, mp4-720, mp4-1080)
    """
    try:
        # Get website URL from request (just host, no protocol)
        website_url = req.headers.get("host", f"{req.client.host}:{req.url.port}")
        
        # Validate trimming parameters if provided
        start_time = request.start_time
        end_time = request.end_time

        if start_time is not None:
            if start_time < 0:
                raise HTTPException(status_code=400, detail="Start time cannot be negative")
            if end_time is not None and end_time <= start_time:
                raise HTTPException(status_code=400, detail="End time must be greater than start time")

        # Create job immediately — pass prefetched video_info if the frontend
        # already fetched it via /api/info so convert_video skips a redundant
        # 5-10 s yt-dlp metadata call.
        job_id = create_job(request.url, request.format, start_time=start_time, end_time=end_time)
        if request.video_info:
            job = get_job_status(job_id)
            if job:
                job.video_title = request.video_info.title

        # Start conversion in background
        background_tasks.add_task(
            converter.convert_video,
            job_id,
            request.url,
            request.format,
            website_url,
            prefetched_info=request.video_info,
            start_time=start_time,
            end_time=end_time,
        )
        
        logger.info(f"Started conversion job {job_id} for format {request.format} (trim: {start_time}-{end_time})")
        
        return ConversionResponse(job_id=job_id)
    
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        logger.error(f"Error starting conversion: {e}")
        raise HTTPException(status_code=500, detail="Failed to start conversion")


@router.get("/status/{job_id}", response_model=JobStatus)
async def get_status(job_id: str):
    """
    Get conversion job status
    
    - **job_id**: Job identifier returned from /convert
    """
    job = get_job_status(job_id)
    
    if not job:
        raise HTTPException(status_code=404, detail="Job not found")
    
    return job


@router.get("/download/{job_id}")
async def download_file(job_id: str):
    """
    Download converted file
    
    - **job_id**: Job identifier returned from /convert
    """
    import re
    
    job = get_job_status(job_id)
    
    if not job:
        raise HTTPException(status_code=404, detail="Job not found")
    
    if job.status != "completed":
        raise HTTPException(status_code=400, detail=f"Job is not completed (status: {job.status})")
    
    file_path = converter.get_file_path(job_id)
    
    if not file_path or not file_path.exists():
        raise HTTPException(status_code=404, detail="File not found")
    
    # Determine media type and create a better filename
    extension = file_path.suffix
    if extension == ".mp3":
        media_type = "audio/mpeg"
    elif extension == ".zip":
        media_type = "application/zip"
    elif extension in [".jpg", ".jpeg"]:
        media_type = "image/jpeg"
    elif extension == ".png":
        media_type = "image/png"
    elif extension == ".webp":
        media_type = "image/webp"
    else:
        media_type = "video/mp4"
    # Create a better filename using video title if available
    if job.video_title:
        # Sanitize the title for filename (remove invalid characters)
        safe_title = re.sub(r'[<>:"/\\|?*]', '', job.video_title)
        safe_title = safe_title.strip()[:100]  # Limit length
        download_filename = f"{safe_title}{extension}"
    else:
        download_filename = file_path.name
    
    return FileResponse(
        path=str(file_path),
        media_type=media_type,
        filename=download_filename
    )

