use crate::{
    answer_judge,
    auth::{User, current_user},
    clock::now,
    error::{Api, ApiError},
    game::{self, ResultRecord, Room, Stage},
    rooms::room_for,
    state::App,
    store::Document,
};
use axum::{
    Json,
    extract::{Path, State},
    http::{HeaderMap, StatusCode},
};
use serde::Deserialize;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};

fn topic_key(topic: &str) -> String {
    format!(
        "TOPIC#{:x}",
        Sha256::digest(game::normalize(topic).as_bytes())
    )
}

fn host(room: &Room, user: &User) -> Result<(), ApiError> {
    if room.host_id != user.id {
        Err(ApiError::forbidden())
    } else {
        Ok(())
    }
}
fn current_round(room: &Room, round: u32) -> Result<(), ApiError> {
    if room.round != round {
        Err(ApiError::conflict("เปลี่ยนรอบแล้ว กรุณาลองใหม่"))
    } else {
        Ok(())
    }
}
async fn persist(app: &App, room: &mut Room, records: Vec<ResultRecord>) -> Result<(), ApiError> {
    let pk = format!("ROOM#{}", room.code);
    let mut extras: Vec<_> = records
        .iter()
        .map(|r| Document::new(&pk, &format!("RECORD#{:010}#{}", r.round, r.user_id), r))
        .collect();
    if let Some(h) = room.history(now()) {
        extras.push(Document::new(&pk, &format!("ROUND#{:010}", h.round), &h));
    }
    let revision = room.revision;
    app.db.save_room(room, Some(revision), extras).await
}

#[derive(Deserialize)]
pub(crate) struct RoundInput {
    round: u32,
}
pub(crate) async fn next_round(
    State(app): State<App>,
    headers: HeaderMap,
    Path(code): Path<String>,
    Json(input): Json<RoundInput>,
) -> Api {
    let u = current_user(&app, &headers).await?;
    let mut r = room_for(&app, &code, &u).await?;
    host(&r, &u)?;
    current_round(&r, input.round)?;
    r.next_round().map_err(ApiError::bad)?;
    let revision = r.revision;
    app.db.save_room(&mut r, Some(revision), vec![]).await?;
    Ok(Json(r.public_view(&u.id, now())))
}
#[derive(Deserialize)]
pub(crate) struct TopicInput {
    round: u32,
    topic: String,
    #[serde(default)]
    hint: String,
}
pub(crate) async fn topic(
    State(app): State<App>,
    headers: HeaderMap,
    Path(code): Path<String>,
    Json(input): Json<TopicInput>,
) -> Api {
    let u = current_user(&app, &headers).await?;
    let mut r = room_for(&app, &code, &u).await?;
    current_round(&r, input.round)?;
    r.set_topic(&u.id, &input.topic, &input.hint, now())
        .map_err(ApiError::bad)?;
    let pk = format!("ROOM#{}", r.code);
    let key = topic_key(&input.topic);
    if app.db.get::<Value>(&pk, &key).await?.is_some() {
        return Err(ApiError::bad("หัวข้อนี้เคยใช้ในห้องแล้ว ลองคำใหม่เลย"));
    }
    let reservation = Document::new(&pk, &key, &json!({"topic": input.topic, "round": r.round}));
    let rev = r.revision;
    app.db
        .save_room(&mut r, Some(rev), vec![reservation])
        .await?;
    Ok(Json(r.public_view(&u.id, now())))
}
#[derive(Deserialize)]
pub(crate) struct GuessInput {
    round: u32,
    answer: String,
}
pub(crate) async fn guess(
    State(app): State<App>,
    headers: HeaderMap,
    Path(code): Path<String>,
    Json(input): Json<GuessInput>,
) -> Api {
    let received_at = now();
    let u = current_user(&app, &headers).await?;
    if input.answer.chars().count() > 100 {
        return Err(ApiError::bad("คำตอบยาวเกินไป"));
    }
    if game::normalize(&input.answer).is_empty() {
        return Err(ApiError::bad("กรอกคำตอบก่อนนะ"));
    }
    resolve_player(
        &app,
        &u,
        &code,
        input.round,
        Some(&input.answer),
        received_at,
    )
    .await
}
pub(crate) async fn surrender(
    State(app): State<App>,
    headers: HeaderMap,
    Path(code): Path<String>,
    Json(input): Json<RoundInput>,
) -> Api {
    let received_at = now();
    let u = current_user(&app, &headers).await?;
    resolve_player(&app, &u, &code, input.round, None, received_at).await
}
async fn resolve_player(
    app: &App,
    user: &User,
    code: &str,
    round: u32,
    answer: Option<&str>,
    received_at: u64,
) -> Api {
    let mut accepted_topic: Option<String> = None;
    for _ in 0..8 {
        let mut room = room_for(app, code, user).await?;
        current_round(&room, round)?;
        room.can_resolve(&user.id).map_err(ApiError::bad)?;
        if let Some(answer) = answer {
            let topic = room
                .topic
                .as_deref()
                .ok_or_else(|| ApiError::internal("ไม่พบหัวข้อของรอบนี้"))?;
            if let Some(accepted) = &accepted_topic {
                if accepted != topic {
                    return Err(ApiError::conflict("หัวข้อเปลี่ยนแล้ว กรุณาลองใหม่"));
                }
            } else if game::normalize(answer) == game::normalize(topic) {
                accepted_topic = Some(topic.to_owned());
            } else {
                let key = format!("{}:{round}:{}", room.code, user.id);
                let accepted = app
                    .answer_judge
                    .equivalent(&key, topic, answer)
                    .await
                    .map_err(|error| match error {
                        answer_judge::JudgeError::Busy => ApiError(
                            StatusCode::TOO_MANY_REQUESTS,
                            "กำลังตรวจคำตอบอยู่ ลองส่งอีกครั้งในอีกสักครู่".into(),
                        ),
                        answer_judge::JudgeError::Unavailable => ApiError(
                            StatusCode::SERVICE_UNAVAILABLE,
                            "ตัวช่วยตรวจคำตอบยังไม่พร้อม กรุณาลองส่งอีกครั้ง หรือใช้คำตอบที่ตรงตัว".into(),
                        ),
                    })?;
                if !accepted {
                    return Err(ApiError::bad(game::INCORRECT_ANSWER));
                }
                accepted_topic = Some(topic.to_owned());

                continue;
            }
        }

        let record = room
            .resolve(&user.id, accepted_topic.as_deref(), received_at)
            .map_err(ApiError::bad)?;
        if room.stage == Stage::Finished {
            room.next_round_at = Some(now() + game::INTERMISSION_MS);
        }
        match persist(app, &mut room, vec![record]).await {
            Ok(()) => return Ok(Json(room.public_view(&user.id, now()))),
            Err(error) if error.0 == StatusCode::CONFLICT => {
                tokio::time::sleep(std::time::Duration::from_millis(rand::random_range(5..35)))
                    .await;
            }
            Err(error) => return Err(error),
        }
    }
    Err(ApiError::conflict("มีผู้เล่นส่งคำตอบพร้อมกันหลายคน กรุณาลองอีกครั้ง"))
}
pub(crate) async fn end_round(
    State(app): State<App>,
    headers: HeaderMap,
    Path(code): Path<String>,
    Json(input): Json<RoundInput>,
) -> Api {
    let u = current_user(&app, &headers).await?;
    let mut r = room_for(&app, &code, &u).await?;
    host(&r, &u)?;
    current_round(&r, input.round)?;
    let results = r.end(now()).map_err(ApiError::bad)?;
    persist(&app, &mut r, results).await?;
    Ok(Json(r.public_view(&u.id, now())))
}
pub(crate) async fn skip_chooser(
    State(app): State<App>,
    headers: HeaderMap,
    Path(code): Path<String>,
    Json(input): Json<RoundInput>,
) -> Api {
    let u = current_user(&app, &headers).await?;
    let mut r = room_for(&app, &code, &u).await?;
    host(&r, &u)?;
    current_round(&r, input.round)?;
    if r.stage != Stage::Choosing {
        return Err(ApiError::bad("สุ่มคนใหม่ได้เฉพาะตอนรอตั้งหัวข้อ"));
    }
    r.stage = Stage::Waiting;
    r.round = r.round.saturating_sub(1);
    r.next_round().map_err(ApiError::bad)?;
    let rev = r.revision;
    app.db.save_room(&mut r, Some(rev), vec![]).await?;
    Ok(Json(r.public_view(&u.id, now())))
}
