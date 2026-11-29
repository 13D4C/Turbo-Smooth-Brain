use crate::{
    clock::now,
    error::{Api, ApiError},
    state::App,
    store::Document,
};
use argon2::{Argon2, PasswordHash, PasswordHasher, PasswordVerifier, password_hash::SaltString};
use axum::{
    Json,
    extract::{ConnectInfo, State},
    http::{HeaderMap, HeaderValue, StatusCode, header},
    response::{IntoResponse, Response},
};
use rand_core::OsRng;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::net::SocketAddr;

#[derive(Clone, Serialize, Deserialize)]
pub(crate) struct User {
    pub(crate) id: String,
    pub(crate) name: String,
    password_hash: String,
}
#[derive(Clone, Serialize, Deserialize)]
struct Session {
    user_id: String,
    expires_at: u64,
}
#[derive(Deserialize)]
pub(crate) struct Credentials {
    username: String,
    password: String,
    name: Option<String>,
}

fn session_key(token: &str) -> String {
    format!("SESSION#{:x}", Sha256::digest(token.as_bytes()))
}
fn token(headers: &HeaderMap) -> Option<String> {
    headers
        .get(header::COOKIE)?
        .to_str()
        .ok()?
        .split(';')
        .find_map(|v| v.trim().strip_prefix("tsb_session=").map(str::to_owned))
}
fn public_user(user: &User) -> Value {
    json!({"id":user.id, "name":user.name})
}
fn cookie(value: &str, max_age: u32) -> HeaderValue {
    let secure = if std::env::var("COOKIE_SECURE").as_deref() == Ok("true") {
        "; Secure"
    } else {
        ""
    };
    HeaderValue::from_str(&format!(
        "tsb_session={value}; Path=/; HttpOnly; SameSite=Lax; Max-Age={max_age}{secure}"
    ))
    .expect("valid cookie")
}
pub(crate) async fn current_user(app: &App, headers: &HeaderMap) -> Result<User, ApiError> {
    let t = token(headers).ok_or_else(ApiError::unauthorized)?;
    let s: Session = app
        .db
        .get(&session_key(&t), "META")
        .await?
        .ok_or_else(ApiError::unauthorized)?;
    if s.expires_at < now() {
        return Err(ApiError::unauthorized());
    }
    app.db
        .get(&format!("USER#{}", s.user_id), "PROFILE")
        .await?
        .ok_or_else(ApiError::unauthorized)
}
async fn limit_auth(app: &App, ip: std::net::IpAddr) -> Result<(), ApiError> {
    let current = now();
    let mut map = app.auth_attempts.lock().await;
    map.retain(|_, (start, _)| current.saturating_sub(*start) < 60_000);
    let entry = map.entry(ip).or_insert((current, 0));
    entry.1 += 1;
    if entry.1 > 30 {
        return Err(ApiError(
            StatusCode::TOO_MANY_REQUESTS,
            "ลองเข้าสู่ระบบบ่อยเกินไป รอสักครู่แล้วลองใหม่".into(),
        ));
    }
    Ok(())
}
fn client_ip(headers: &HeaderMap, addr: SocketAddr) -> std::net::IpAddr {
    if std::env::var("TRUST_PROXY").as_deref() == Ok("true") {
        if let Some(ip) = headers
            .get("x-real-ip")
            .and_then(|h| h.to_str().ok())
            .and_then(|h| h.parse().ok())
        {
            return ip;
        }
    }
    addr.ip()
}
async fn issue_session(app: &App, user: &User) -> Result<Response, ApiError> {
    let t = format!(
        "{}{}",
        uuid::Uuid::new_v4().simple(),
        uuid::Uuid::new_v4().simple()
    );
    app.db
        .put(
            Document::new(
                &session_key(&t),
                "META",
                &Session {
                    user_id: user.id.clone(),
                    expires_at: now() + 7 * 24 * 3600 * 1000,
                },
            ),
            true,
        )
        .await?;
    Ok((
        [(header::SET_COOKIE, cookie(&t, 604800))],
        Json(public_user(user)),
    )
        .into_response())
}
pub(crate) async fn register(
    State(app): State<App>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    Json(input): Json<Credentials>,
) -> Result<Response, ApiError> {
    limit_auth(&app, client_ip(&headers, addr)).await?;
    let id = input.username.trim().to_ascii_lowercase();
    if !(3..=24).contains(&id.len()) || !id.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'_')
    {
        return Err(ApiError::bad("ชื่อผู้ใช้ต้องเป็น a–z, 0–9 หรือ _ ความยาว 3–24 ตัว"));
    }
    if !(8..=128).contains(&input.password.len()) {
        return Err(ApiError::bad("รหัสผ่านต้องยาว 8–128 ไบต์"));
    }
    let name = input.name.unwrap_or(id.clone()).trim().to_owned();
    if name.is_empty() || name.chars().count() > 32 {
        return Err(ApiError::bad("ชื่อเล่นต้องยาว 1–32 ตัวอักษร"));
    }
    let hash = tokio::task::spawn_blocking(move || {
        Argon2::default()
            .hash_password(input.password.as_bytes(), &SaltString::generate(&mut OsRng))
            .map(|v| v.to_string())
    })
    .await
    .map_err(|_| ApiError::internal("สมัครสมาชิกไม่สำเร็จ"))?
    .map_err(|_| ApiError::internal("สมัครสมาชิกไม่สำเร็จ"))?;
    let user = User {
        id,
        name,
        password_hash: hash,
    };
    app.db
        .put(
            Document::new(&format!("USER#{}", user.id), "PROFILE", &user),
            true,
        )
        .await?;
    issue_session(&app, &user).await
}
pub(crate) async fn login(
    State(app): State<App>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    Json(input): Json<Credentials>,
) -> Result<Response, ApiError> {
    limit_auth(&app, client_ip(&headers, addr)).await?;
    let id = input.username.trim().to_ascii_lowercase();
    if input.password.len() > 128 || id.len() > 24 {
        return Err(ApiError::unauthorized());
    }
    let user: User = app
        .db
        .get(&format!("USER#{id}"), "PROFILE")
        .await?
        .ok_or_else(|| ApiError(StatusCode::UNAUTHORIZED, "ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง".into()))?;
    let hash = user.password_hash.clone();
    let valid = tokio::task::spawn_blocking(move || {
        PasswordHash::new(&hash).is_ok_and(|h| {
            Argon2::default()
                .verify_password(input.password.as_bytes(), &h)
                .is_ok()
        })
    })
    .await
    .unwrap_or(false);
    if !valid {
        return Err(ApiError(
            StatusCode::UNAUTHORIZED,
            "ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง".into(),
        ));
    }
    issue_session(&app, &user).await
}
pub(crate) async fn me(State(app): State<App>, headers: HeaderMap) -> Api {
    Ok(Json(public_user(&current_user(&app, &headers).await?)))
}
pub(crate) async fn logout(
    State(app): State<App>,
    headers: HeaderMap,
    Json(_): Json<Value>,
) -> Result<Response, ApiError> {
    if let Some(t) = token(&headers) {
        app.db.delete(&session_key(&t), "META").await?;
    }
    Ok((
        [(header::SET_COOKIE, cookie("", 0))],
        Json(json!({"ok":true})),
    )
        .into_response())
}
