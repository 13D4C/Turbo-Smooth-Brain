use crate::{
    auth::{User, current_user},
    clock::now,
    error::{Api, ApiError},
    game::{Player, Room, RoundHistory, Stage},
    leaderboard::{self, Score},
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
use std::collections::HashMap;

pub(crate) async fn room_for(app: &App, code: &str, user: &User) -> Result<Room, ApiError> {
    let room: Room = app
        .db
        .get(&format!("ROOM#{}", code.to_ascii_uppercase()), "STATE")
        .await?
        .ok_or_else(|| ApiError(StatusCode::NOT_FOUND, "ไม่พบห้องนี้ ลองเช็กรหัสอีกทีนะ".into()))?;
    if !room.is_member(&user.id) {
        return Err(ApiError::forbidden());
    }
    Ok(room)
}
#[derive(Deserialize)]
pub(crate) struct NewRoom {
    name: String,
}
pub(crate) async fn create_room(
    State(app): State<App>,
    headers: HeaderMap,
    Json(input): Json<NewRoom>,
) -> Api {
    let user = current_user(&app, &headers).await?;
    let name = input.name.trim();
    if name.is_empty() || name.chars().count() > 48 {
        return Err(ApiError::bad("ชื่อห้องต้องยาว 1–48 ตัวอักษร"));
    }
    const ALPHABET: &[u8] = b"ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    for _ in 0..5 {
        let code: String = (0..6)
            .map(|_| ALPHABET[rand::random_range(0..ALPHABET.len())] as char)
            .collect();
        let mut room = Room::new(
            code.clone(),
            name.into(),
            Player {
                id: user.id.clone(),
                name: user.name.clone(),
            },
        );
        let membership = Document::new(
            &format!("USER#{}", user.id),
            &format!("ROOM#{code}"),
            &json!({"code":code,"name":name}),
        );
        match app.db.save_room(&mut room, None, vec![membership]).await {
            Ok(_) => return Ok(Json(room.public_view(&user.id, now()))),
            Err(e) if e.0 == StatusCode::CONFLICT => continue,
            Err(e) => return Err(e),
        }
    }
    Err(ApiError::internal("สร้างรหัสห้องไม่สำเร็จ ลองอีกครั้ง"))
}
pub(crate) async fn my_rooms(State(app): State<App>, headers: HeaderMap) -> Api {
    let user = current_user(&app, &headers).await?;
    let memberships: Vec<Value> = app.db.query(&format!("USER#{}", user.id), "ROOM#").await?;
    let codes: Vec<String> = memberships
        .into_iter()
        .rev()
        .take(40)
        .filter_map(|membership| membership["code"].as_str().map(str::to_owned))
        .collect();
    let mut loaded: HashMap<_, _> = app
        .db
        .get_rooms(&codes)
        .await?
        .into_iter()
        .map(|room| (room.code.clone(), room))
        .collect();
    let rooms: Vec<_> = codes.iter().filter_map(|code| loaded.remove(code))
        .filter(|room| room.is_member(&user.id))
        .map(|room| json!({"code":room.code,"name":room.name,"players":room.players.len(),"round":room.round,"stage":room.stage})).collect();
    Ok(Json(json!(rooms)))
}
pub(crate) async fn join_room(
    State(app): State<App>,
    headers: HeaderMap,
    Path(code): Path<String>,
    Json(_): Json<Value>,
) -> Api {
    let user = current_user(&app, &headers).await?;
    let code = code.trim().to_ascii_uppercase();
    let mut room: Room = app
        .db
        .get(&format!("ROOM#{code}"), "STATE")
        .await?
        .ok_or_else(|| ApiError(StatusCode::NOT_FOUND, "ไม่พบห้องนี้".into()))?;
    if !room.is_member(&user.id) {
        if room.stage == Stage::Guessing {
            return Err(ApiError::bad("เพื่อนกำลังเล่นอยู่ เข้ามาได้ตอนพักรอบหรือรอตั้งหัวข้อนะ"));
        }
        if room.players.len() >= 12 {
            return Err(ApiError::bad("ห้องเต็มแล้ว (สูงสุด 12 คน)"));
        }
        room.players.push(Player {
            id: user.id.clone(),
            name: user.name.clone(),
        });
        if room.host_id.is_empty() {
            room.host_id = user.id.clone();
        }
        let pk = format!("USER#{}", user.id);
        let sk = format!("ROOM#{code}");
        let exists: Option<Value> = app.db.get(&pk, &sk).await?;
        let extras = if exists.is_some() {
            vec![]
        } else {
            vec![Document::new(
                &pk,
                &sk,
                &json!({"code":code,"name":room.name}),
            )]
        };
        let revision = room.revision;
        app.db.save_room(&mut room, Some(revision), extras).await?;
    }
    Ok(Json(room.public_view(&user.id, now())))
}
pub(crate) async fn get_room(
    State(app): State<App>,
    headers: HeaderMap,
    Path(code): Path<String>,
) -> Api {
    let user = current_user(&app, &headers).await?;
    let mut room = room_for(&app, &code, &user).await?;
    if room.stage == Stage::Finished
        && room.next_round_at.is_some_and(|t| now() >= t)
        && room.players.len() >= 2
    {
        room.next_round().map_err(ApiError::bad)?;
        let revision = room.revision;
        match app.db.save_room(&mut room, Some(revision), vec![]).await {
            Ok(_) => (),
            Err(e) if e.0 == StatusCode::CONFLICT => {
                room = room_for(&app, &code, &user).await?;
            }
            Err(e) => return Err(e),
        }
    }
    Ok(Json(room.public_view(&user.id, now())))
}
pub(crate) async fn leave(
    State(app): State<App>,
    headers: HeaderMap,
    Path(code): Path<String>,
    Json(_): Json<Value>,
) -> Api {
    let u = current_user(&app, &headers).await?;
    let mut r = room_for(&app, &code, &u).await?;
    if r.stage == Stage::Guessing {
        return Err(ApiError::bad(
            "ออกจากห้องได้เมื่อจบรอบ เจ้าของห้องสามารถกดจบรอบได้",
        ));
    }
    r.players.retain(|p| p.id != u.id);
    if r.host_id == u.id {
        r.host_id = r.players.first().map(|p| p.id.clone()).unwrap_or_default();
    }
    if r.players.len() < 2 || r.chooser_id.as_deref() == Some(&u.id) {
        if r.stage == Stage::Choosing {
            r.round = r.round.saturating_sub(1);
        }
        r.stage = Stage::Waiting;
        r.next_round_at = None;
        r.topic = None;
        r.results.clear();
    }
    let rev = r.revision;
    app.db.save_room(&mut r, Some(rev), vec![]).await?;
    Ok(Json(json!({"ok":true})))
}
pub(crate) async fn history(
    State(app): State<App>,
    headers: HeaderMap,
    Path(code): Path<String>,
) -> Api<Vec<RoundHistory>> {
    let u = current_user(&app, &headers).await?;
    let r = room_for(&app, &code, &u).await?;
    let mut records = app.db.query(&format!("ROOM#{}", r.code), "ROUND#").await?;
    records.reverse();
    Ok(Json(records))
}
pub(crate) async fn leaderboard(
    State(app): State<App>,
    headers: HeaderMap,
    Path(code): Path<String>,
) -> Api<Vec<Score>> {
    let user = current_user(&app, &headers).await?;
    let room = room_for(&app, &code, &user).await?;
    let scores = app
        .leaderboards
        .get_or_load(&room.code, room.revision, || async {
            let records = app
                .db
                .query(&format!("ROOM#{}", room.code), "RECORD#")
                .await?;
            Ok(leaderboard::summarize(&room, records))
        })
        .await?;
    Ok(Json(scores))
}
