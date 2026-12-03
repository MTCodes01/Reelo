use crate::converter::{fetch_video_info, start_conversion_job, AppState};
use crate::models::ConvertRequest;
use crate::tools::get_tool_status;
use axum::extract::{Path as AxumPath, Query, State};
use axum::http::StatusCode;
use axum::response::IntoResponse;
use axum::routing::{get, post};
use axum::{Json, Router};
use serde::{Deserialize, Serialize};
use std::net::SocketAddr;
use std::sync::Arc;
use tauri::AppHandle;
use tauri_plugin_opener::OpenerExt;
use tower_http::cors::CorsLayer;

#[derive(Clone)]
struct BridgeState {
    app_state: Arc<AppState>,
    app_handle: AppHandle,
}

#[derive(Deserialize)]
struct InfoQuery {
    url: String,
}

#[derive(Serialize)]
struct HealthResponse {
    status: &'static str,
    app: &'static str,
    version: &'static str,
    tools_ready: bool,
    download_dir: String,
}

#[derive(Serialize)]
struct ConvertAccepted {
    job_id: String,
    message: &'static str,
}

#[derive(Serialize)]
struct ErrorBody {
    detail: String,
}

async fn ensure_enabled(state: &BridgeState) -> Result<(), (StatusCode, Json<ErrorBody>)> {
    if !state.app_state.settings.read().await.extension_bridge_enabled {
        return Err((
            StatusCode::SERVICE_UNAVAILABLE,
            Json(ErrorBody {
                detail: "Extension bridge is disabled in Reelo Desktop settings".to_string(),
            }),
        ));
    }
    Ok(())
}

async fn health(State(state): State<BridgeState>) -> impl IntoResponse {
    if let Err(err) = ensure_enabled(&state).await {
        return err.into_response();
    }
    let tools = get_tool_status(Some(&state.app_handle));
    let download_dir = state.app_state.settings.read().await.download_dir.clone();
    Json(HealthResponse {
        status: "ok",
        app: "reelo-desktop",
        version: env!("CARGO_PKG_VERSION"),
        tools_ready: tools.ready,
        download_dir,
    })
    .into_response()
}

async fn info(
    State(state): State<BridgeState>,
    Query(query): Query<InfoQuery>,
) -> impl IntoResponse {
    if let Err(err) = ensure_enabled(&state).await {
        return err.into_response();
    }
    let settings = state.app_state.settings.read().await.clone();
    match fetch_video_info(&query.url, &settings, Some(&state.app_handle)).await {
        Ok(info) => Json(info).into_response(),
        Err(e) => (StatusCode::BAD_REQUEST, Json(ErrorBody { detail: e })).into_response(),
    }
}

async fn convert(
    State(state): State<BridgeState>,
    Json(mut req): Json<ConvertRequest>,
) -> impl IntoResponse {
    if let Err(err) = ensure_enabled(&state).await {
        return err.into_response();
    }
    if req.source.is_none() {
        req.source = Some("extension".to_string());
    }
    match start_conversion_job(
        Arc::clone(&state.app_state),
        Some(state.app_handle.clone()),
        req,
        None,
    )
    .await
    {
        Ok(job) => Json(ConvertAccepted {
            job_id: job.job_id,
            message: "Local desktop conversion started",
        })
        .into_response(),
        Err(e) => (StatusCode::BAD_REQUEST, Json(ErrorBody { detail: e })).into_response(),
    }
}

async fn status(
    State(state): State<BridgeState>,
    AxumPath(job_id): AxumPath<String>,
) -> impl IntoResponse {
    if let Err(err) = ensure_enabled(&state).await {
        return err.into_response();
    }
    let jobs = state.app_state.jobs.read().await;
    match jobs.iter().find(|j| j.job_id == job_id) {
        Some(job) => Json(job.clone()).into_response(),
        None => (
            StatusCode::NOT_FOUND,
            Json(ErrorBody {
                detail: "Job not found".to_string(),
            }),
        )
            .into_response(),
    }
}

async fn list_jobs(State(state): State<BridgeState>) -> impl IntoResponse {
    if let Err(err) = ensure_enabled(&state).await {
        return err.into_response();
    }
    let jobs = state.app_state.jobs.read().await;
    Json(jobs.clone()).into_response()
}

async fn open_job(
    State(state): State<BridgeState>,
    AxumPath(job_id): AxumPath<String>,
) -> impl IntoResponse {
    if let Err(err) = ensure_enabled(&state).await {
        return err.into_response();
    }
    let path = {
        let jobs = state.app_state.jobs.read().await;
        jobs.iter()
            .find(|j| j.job_id == job_id)
            .and_then(|j| j.file_path.clone())
    };
    if let Some(file_path) = path {
        let _ = state.app_handle.opener().reveal_item_in_dir(&file_path);
        Json(serde_json::json!({ "ok": true })).into_response()
    } else {
        (
            StatusCode::NOT_FOUND,
            Json(ErrorBody {
                detail: "File not found".to_string(),
            }),
        )
            .into_response()
    }
}

pub fn spawn_bridge_server(app_state: Arc<AppState>, app_handle: AppHandle, port: u16) {
    tokio::spawn(async move {
        let bridge_state = BridgeState {
            app_state,
            app_handle,
        };
        let app = Router::new()
            .route("/health", get(health))
            .route("/api/info", get(info))
            .route("/api/convert", post(convert))
            .route("/api/status/{job_id}", get(status))
            .route("/api/jobs", get(list_jobs))
            .route("/api/open/{job_id}", post(open_job))
            .layer(CorsLayer::permissive())
            .with_state(bridge_state);

        let addr = SocketAddr::from(([127, 0, 0, 1], port));
        if let Ok(listener) = tokio::net::TcpListener::bind(addr).await {
            let _ = axum::serve(listener, app).await;
        }
    });
}
