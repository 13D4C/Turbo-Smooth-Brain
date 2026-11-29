use crate::{
    auth, comments,
    error::{Api, ApiError},
    rooms, rounds,
    state::App,
};
use axum::{
    Json, Router,
    extract::{DefaultBodyLimit, State},
    http::{HeaderValue, StatusCode, header},
    response::Response,
    routing::{get, post},
};
use serde_json::{Value, json};
use tower_http::trace::TraceLayer;

pub(crate) fn router(state: App) -> Router {
    Router::new()
        .route("/api/health", get(health))
        .route("/api/auth/register", post(auth::register))
        .route("/api/auth/login", post(auth::login))
        .route("/api/auth/me", get(auth::me))
        .route("/api/auth/logout", post(auth::logout))
        .route("/api/rooms", get(rooms::my_rooms).post(rooms::create_room))
        .route("/api/rooms/{code}", get(rooms::get_room))
        .route("/api/rooms/{code}/join", post(rooms::join_room))
        .route("/api/rooms/{code}/next", post(rounds::next_round))
        .route("/api/rooms/{code}/topic", post(rounds::topic))
        .route("/api/rooms/{code}/guess", post(rounds::guess))
        .route("/api/rooms/{code}/surrender", post(rounds::surrender))
        .route("/api/rooms/{code}/end", post(rounds::end_round))
        .route("/api/rooms/{code}/skip", post(rounds::skip_chooser))
        .route("/api/rooms/{code}/leave", post(rooms::leave))
        .route("/api/rooms/{code}/history", get(rooms::history))
        .route("/api/rooms/{code}/leaderboard", get(rooms::leaderboard))
        .route(
            "/api/rooms/{code}/rounds/{round}/comments",
            get(comments::list)
                .post(comments::create)
                .layer(DefaultBodyLimit::max(comments::COMMENT_BODY_LIMIT)),
        )
        .route(
            "/api/rooms/{code}/rounds/{round}/comments/{id}/image",
            get(comments::image),
        )
        .layer(DefaultBodyLimit::max(4096))
        .layer(axum::middleware::map_response(no_store))
        .layer(TraceLayer::new_for_http())
        .with_state(state)
}

async fn no_store(mut response: Response) -> Response {
    response
        .headers_mut()
        .entry(header::CACHE_CONTROL)
        .or_insert(HeaderValue::from_static("no-store"));
    response
}

async fn health(State(app): State<App>) -> Api {
    app.db
        .get::<Value>("HEALTHCHECK", "META")
        .await
        .map_err(|_| {
            ApiError(
                StatusCode::SERVICE_UNAVAILABLE,
                "DynamoDB is unavailable".into(),
            )
        })?;
    Ok(Json(json!({"status":"ok", "database":"ok"})))
}
