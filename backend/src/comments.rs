use axum::{
    Json, extract::{Multipart, Path, State, multipart::{Field, MultipartError}},
    http::{HeaderMap, HeaderValue, StatusCode, header}, response::{IntoResponse, Response},
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};

use crate::{auth::current_user, clock::now, error::{Api, ApiError}, game::RoundHistory, media::{MAX_IMAGE_BYTES, inspect_image}, rooms::room_for, state::App, store::Document};

pub const COMMENT_BODY_LIMIT: usize = MAX_IMAGE_BYTES + 64 * 1024;
const MAX_TEXT_CHARS: usize = 1000;

#[derive(Clone, Serialize, Deserialize)]
struct ImageReference { key: String, content_type: String, width: u32, height: u32, bytes: usize }

#[derive(Clone, Serialize, Deserialize)]
struct Comment {
    id: String, round: u32, user_id: String, name: String,
    text: String, created_at: u64, image: Option<ImageReference>,
}

impl Comment {
    fn public(&self, code: &str) -> Value {
        json!({
            "id": self.id, "round": self.round, "user_id": self.user_id, "name": self.name,
            "text": self.text, "created_at": self.created_at,
            "image": self.image.as_ref().map(|image| json!({
                "url": format!("/api/rooms/{code}/rounds/{}/comments/{}/image", self.round, self.id),
                "content_type": image.content_type, "width": image.width, "height": image.height, "bytes": image.bytes,
            })),
        })
    }
}

fn partition(code: &str, round: u32) -> String { format!("ROOM#{code}#ROUND#{round:010}") }

async fn check_round(app: &App, room: &crate::game::Room, round: u32) -> Result<(), ApiError> {
    if round == 0 || round > room.round { return Err(ApiError::bad("ไม่พบโจทย์รอบนี้")); }
    if round == room.round && room.topic.is_some() { return Ok(()); }
    if app.db.get::<RoundHistory>(&format!("ROOM#{}", room.code), &format!("ROUND#{round:010}")).await?.is_some() {
        return Ok(());
    }
    Err(ApiError::bad("รอบนี้ยังไม่ได้ตั้งโจทย์"))
}

pub async fn list(State(app): State<App>, headers: HeaderMap, Path((code, round)): Path<(String, u32)>) -> Api<Vec<Value>> {
    let user = current_user(&app, &headers).await?;
    let room = room_for(&app, &code, &user).await?;
    check_round(&app, &room, round).await?;
    let mut comments: Vec<Comment> = app.db.query_recent(&partition(&room.code, round), "COMMENT#", 100).await?;
    comments.reverse();
    Ok(Json(comments.iter().map(|comment| comment.public(&room.code)).collect()))
}

fn multipart_error(error: MultipartError) -> ApiError {
    if error.status() == StatusCode::PAYLOAD_TOO_LARGE {
        ApiError(StatusCode::PAYLOAD_TOO_LARGE, "รูปต้องมีขนาดไม่เกิน 5 MB".into())
    } else { ApiError::bad("อ่านข้อมูลอัปโหลดไม่สำเร็จ กรุณาลองใหม่") }
}

async fn read_field(mut field: Field<'_>, max: usize) -> Result<Vec<u8>, ApiError> {
    let mut bytes = Vec::new();
    while let Some(chunk) = field.chunk().await.map_err(multipart_error)? {
        if chunk.len() > max.saturating_sub(bytes.len()) {
            return Err(ApiError(StatusCode::PAYLOAD_TOO_LARGE, "รูปต้องไม่เกิน 5 MB และข้อความไม่เกิน 1000 ตัวอักษร".into()));
        }
        bytes.extend_from_slice(&chunk);
    }
    Ok(bytes)
}

fn validate_text(text: &str, has_image: bool) -> Result<String, ApiError> {
    let text = text.trim();
    if text.chars().count() > MAX_TEXT_CHARS { return Err(ApiError::bad("คอมเมนต์ต้องไม่เกิน 1000 ตัวอักษร")); }
    if text.is_empty() && !has_image { return Err(ApiError::bad("พิมพ์คอมเมนต์หรือแนบรูปก่อนส่งนะ")); }
    Ok(text.to_owned())
}

pub async fn create(
    State(app): State<App>, headers: HeaderMap, Path((code, round)): Path<(String, u32)>, mut multipart: Multipart,
) -> Result<(StatusCode, Json<Value>), ApiError> {
    let user = current_user(&app, &headers).await?;
    let room = room_for(&app, &code, &user).await?;
    check_round(&app, &room, round).await?;
    let mut text = None;
    let mut image = None;
    while let Some(field) = multipart.next_field().await.map_err(multipart_error)? {
        match field.name().unwrap_or_default().to_owned().as_str() {
            "text" if text.is_none() => {
                let bytes = read_field(field, MAX_TEXT_CHARS * 4).await?;
                text = Some(String::from_utf8(bytes).map_err(|_| ApiError::bad("ข้อความต้องเป็น UTF-8"))?);
            },
            "image" if image.is_none() => image = Some(read_field(field, MAX_IMAGE_BYTES).await?),
            _ => return Err(ApiError::bad("แนบรูปได้ครั้งละ 1 รูป และต้องไม่มีช่องข้อมูลซ้ำ")),
        }
    }
    let text = validate_text(text.as_deref().unwrap_or_default(), image.is_some())?;
    let created_at = now();
    let id = format!("{created_at:013}-{}", uuid::Uuid::new_v4().simple());
    let image = if let Some(bytes) = image {
        let permit = app.image_jobs.clone().acquire_owned().await.map_err(|_| ApiError::internal("ระบบอัปโหลดไม่พร้อม"))?;
        let (bytes, info) = tokio::task::spawn_blocking(move || {
            let _permit = permit;
            inspect_image(&bytes).map(|info| (bytes, info))
        }).await.map_err(|_| ApiError::internal("ตรวจรูปภาพไม่สำเร็จ"))??;
        let key = format!("rooms/{}/rounds/{round:010}/{id}.{}", room.code, info.extension);
        let size = bytes.len();
        app.media.put(&key, bytes, info.content_type).await?;
        Some(ImageReference { key, content_type: info.content_type.into(), width: info.width, height: info.height, bytes: size })
    } else { None };
    let comment = Comment { id, round, user_id: user.id, name: user.name, text, created_at, image };
    let write = app.db.put(Document::new(&partition(&room.code, round), &format!("COMMENT#{}", comment.id), &comment), true).await;
    if let Err(error) = write {

        match app.db.get::<Comment>(&partition(&room.code, round), &format!("COMMENT#{}", comment.id)).await {
            Ok(Some(_)) => return Ok((StatusCode::CREATED, Json(comment.public(&room.code)))),
            Ok(None) => {
                if let Some(image) = &comment.image {
                    if let Err(error) = app.media.delete(&image.key).await { tracing::warn!(error = ?error, "Could not clean up an unreferenced image"); }
                }
            },
            Err(_) => (),
        }
        return Err(error);
    }
    Ok((StatusCode::CREATED, Json(comment.public(&room.code))))
}

fn valid_id(id: &str) -> bool {
    let Some((timestamp, uuid)) = id.split_once('-') else { return false; };
    timestamp.len() == 13 && timestamp.bytes().all(|c| c.is_ascii_digit())
        && uuid.len() == 32 && uuid.bytes().all(|c| c.is_ascii_hexdigit())
}

fn etag_matches(headers: &HeaderMap, etag: &str) -> bool {
    headers.get_all(header::IF_NONE_MATCH).iter().filter_map(|value| value.to_str().ok())
        .flat_map(|value| value.split(',')).any(|value| {
            let value = value.trim();
            value == "*" || value.strip_prefix("W/").unwrap_or(value) == etag
        })
}

pub async fn image(
    State(app): State<App>, headers: HeaderMap, Path((code, round, id)): Path<(String, u32, String)>,
) -> Result<Response, ApiError> {
    let user = current_user(&app, &headers).await?;
    let room = room_for(&app, &code, &user).await?;
    if !valid_id(&id) { return Err(ApiError::bad("รหัสรูปภาพไม่ถูกต้อง")); }
    let comment: Comment = app.db.get(&partition(&room.code, round), &format!("COMMENT#{id}")).await?
        .ok_or_else(|| ApiError(StatusCode::NOT_FOUND, "ไม่พบคอมเมนต์นี้".into()))?;
    let image = comment.image.ok_or_else(|| ApiError(StatusCode::NOT_FOUND, "คอมเมนต์นี้ไม่มีรูปภาพ".into()))?;
    let content_type = match image.content_type.as_str() {
        "image/jpeg" => "image/jpeg", "image/png" => "image/png", "image/gif" => "image/gif", "image/webp" => "image/webp",
        _ => return Err(ApiError::internal("ชนิดรูปภาพไม่ถูกต้อง")),
    };


    let etag = format!("\"{:x}\"", Sha256::digest(image.key.as_bytes()));
    let response_headers = [
        (header::CONTENT_TYPE, HeaderValue::from_static(content_type)),
        (header::CONTENT_DISPOSITION, HeaderValue::from_static("inline")),
        (header::X_CONTENT_TYPE_OPTIONS, HeaderValue::from_static("nosniff")),
        (header::CACHE_CONTROL, HeaderValue::from_static("private, no-cache")),
        (header::VARY, HeaderValue::from_static("Cookie")),
        (header::ETAG, HeaderValue::from_str(&etag).expect("hex image etag")),
    ];
    if etag_matches(&headers, &etag) { return Ok((StatusCode::NOT_MODIFIED, response_headers).into_response()); }
    let bytes = app.media.get(&image.key).await?;
    Ok((response_headers, bytes).into_response())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn comments_accept_images_without_text_but_not_empty_submissions() {
        assert_eq!(validate_text("   ", true).unwrap(), "");
        assert!(validate_text("   ", false).is_err());
        assert_eq!(validate_text(" แซวเพื่อน ", false).unwrap(), "แซวเพื่อน");
        assert!(validate_text(&"ก".repeat(1001), false).is_err());
        assert!(validate_text(&"ก".repeat(1000), false).is_ok());
    }

    #[test]
    fn image_ids_cannot_include_paths_or_other_round_keys() {
        assert!(valid_id("1795846800000-0123456789abcdef0123456789abcdef"));
        for id in ["../secret", "", "1795846800000-../secret", "1795846800000-0123456789abcdef0123456789abcdeg"] {
            assert!(!valid_id(id));
        }
    }

    #[test]
    fn image_revalidation_accepts_lists_and_weak_tags_but_not_other_images() {
        let mut headers = HeaderMap::new();
        headers.insert(header::IF_NONE_MATCH, HeaderValue::from_static("\"other\", W/\"image\""));
        assert!(etag_matches(&headers, "\"image\""));
        assert!(!etag_matches(&headers, "\"different\""));
        headers.insert(header::IF_NONE_MATCH, HeaderValue::from_static("*"));
        assert!(etag_matches(&headers, "\"image\""));
    }
}
