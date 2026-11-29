use axum::{
    Json,
    http::StatusCode,
    response::{IntoResponse, Response},
};
use serde_json::{Value, json};

#[derive(Debug)]
pub(crate) struct ApiError(pub(crate) StatusCode, pub(crate) String);
impl ApiError {
    pub(crate) fn bad(m: &str) -> Self {
        Self(StatusCode::BAD_REQUEST, m.into())
    }
    pub(crate) fn conflict(m: &str) -> Self {
        Self(StatusCode::CONFLICT, m.into())
    }
    pub(crate) fn internal(m: &str) -> Self {
        Self(StatusCode::INTERNAL_SERVER_ERROR, m.into())
    }
    pub(crate) fn forbidden() -> Self {
        Self(StatusCode::FORBIDDEN, "คุณไม่มีสิทธิ์ทำรายการนี้".into())
    }
    pub(crate) fn unauthorized() -> Self {
        Self(StatusCode::UNAUTHORIZED, "กรุณาเข้าสู่ระบบก่อน".into())
    }
}
impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        (self.0, Json(json!({"error": self.1}))).into_response()
    }
}
pub(crate) type Api<T = Value> = Result<Json<T>, ApiError>;
