use rand::seq::IndexedRandom;
use serde::{Deserialize, Serialize};
use unicode_normalization::UnicodeNormalization;

pub const INTERMISSION_MS: u64 = 8_000;
pub const INCORRECT_ANSWER: &str = "ยังไม่ใช่! ลองอีกครั้ง เวลายังเดินอยู่นะ";

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum Stage { Waiting, Choosing, Guessing, Finished }

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Player { pub id: String, pub name: String }

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum Outcome { Playing, Solved, Surrendered, Ended }

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct ResultRecord {
    pub user_id: String,
    pub name: String,
    pub round: u32,
    pub outcome: Outcome,
    pub elapsed_ms: u64,
    pub finished_at: Option<u64>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Room {
    pub code: String,
    pub name: String,
    pub host_id: String,
    pub players: Vec<Player>,
    pub stage: Stage,
    pub round: u32,
    pub chooser_id: Option<String>,
    pub topic: Option<String>,
    pub hint: String,
    pub results: Vec<ResultRecord>,
    pub started_at: Option<u64>,
    pub next_round_at: Option<u64>,
    pub revision: u64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct RoundHistory {
    pub round: u32,
    pub topic: String,
    pub hint: String,
    pub chooser_id: String,
    pub finished_at: u64,
    pub results: Vec<ResultRecord>,
}

pub fn normalize(value: &str) -> String {
    value.nfkc().collect::<String>().split_whitespace().collect::<Vec<_>>().join(" ").to_lowercase()
}

impl Room {
    pub fn new(code: String, name: String, host: Player) -> Self {
        Self { code, name, host_id: host.id.clone(), players: vec![host], stage: Stage::Waiting,
            round: 0, chooser_id: None, topic: None, hint: String::new(),
            results: vec![], started_at: None, next_round_at: None, revision: 0 }
    }

    pub fn is_member(&self, id: &str) -> bool { self.players.iter().any(|p| p.id == id) }

    pub fn next_round(&mut self) -> Result<(), &'static str> {
        if self.players.len() < 2 { return Err("ต้องมีผู้เล่นอย่างน้อย 2 คน"); }
        if self.stage != Stage::Waiting && self.stage != Stage::Finished { return Err("รอบก่อนยังไม่จบ"); }
        let candidates: Vec<_> = self.players.iter().filter(|p| Some(&p.id) != self.chooser_id.as_ref()).collect();
        let chooser = candidates.choose(&mut rand::rng()).ok_or("ไม่มีผู้ตั้งหัวข้อ")?;
        self.chooser_id = Some(chooser.id.clone());
        self.round = self.round.checked_add(1).ok_or("จำนวนรอบเกินขีดจำกัด กรุณาสร้างห้องใหม่")?;
        self.stage = Stage::Choosing;
        self.topic = None;
        self.hint.clear();
        self.started_at = None;
        self.next_round_at = None;
        self.results.clear();
        Ok(())
    }

    pub fn set_topic(&mut self, actor: &str, topic: &str, hint: &str, now: u64) -> Result<(), &'static str> {
        if self.stage != Stage::Choosing || self.chooser_id.as_deref() != Some(actor) { return Err("เฉพาะคนที่ถูกสุ่มเท่านั้นที่ตั้งหัวข้อได้"); }
        let normalized = normalize(topic);
        if normalized.is_empty() || topic.chars().count() > 100 { return Err("หัวข้อต้องยาว 1–100 ตัวอักษร"); }
        if hint.chars().count() > 160 { return Err("คำใบ้ต้องไม่เกิน 160 ตัวอักษร"); }
        self.topic = Some(topic.trim().to_owned());
        self.hint = hint.trim().to_owned();
        self.started_at = Some(now);
        self.stage = Stage::Guessing;
        self.results = self.players.iter().filter(|p| p.id != actor).map(|p| ResultRecord {
            user_id: p.id.clone(), name: p.name.clone(), round: self.round, outcome: Outcome::Playing,
            elapsed_ms: 0, finished_at: None,
        }).collect();
        Ok(())
    }

    pub fn can_resolve(&self, actor: &str) -> Result<(), &'static str> {
        if self.stage != Stage::Guessing { return Err("ตอนนี้ยังตอบไม่ได้"); }
        let result = self.results.iter().find(|r| r.user_id == actor).ok_or("คนตั้งหัวข้อไม่ต้องตอบนะ")?;
        if result.outcome != Outcome::Playing { return Err("คุณจบรอบนี้แล้ว"); }
        Ok(())
    }

    pub fn resolve(&mut self, actor: &str, answer: Option<&str>, now: u64) -> Result<ResultRecord, &'static str> {
        self.can_resolve(actor)?;
        if let Some(answer) = answer {
            if normalize(answer) != normalize(self.topic.as_deref().unwrap_or_default()) { return Err(INCORRECT_ANSWER); }
        }
        let result = self.results.iter_mut().find(|r| r.user_id == actor).ok_or("คนตั้งหัวข้อไม่ต้องตอบนะ");
        let result = result?;
        if result.outcome != Outcome::Playing { return Err("คุณจบรอบนี้แล้ว"); }
        result.outcome = if answer.is_some() { Outcome::Solved } else { Outcome::Surrendered };
        result.elapsed_ms = now.saturating_sub(self.started_at.unwrap_or(now));
        result.finished_at = Some(now);
        let record = result.clone();
        self.finish_if_ready(now);
        Ok(record)
    }

    pub fn end(&mut self, now: u64) -> Result<Vec<ResultRecord>, &'static str> {
        if self.stage != Stage::Guessing { return Err("ยังไม่มีรอบที่กำลังจับเวลา"); }
        let mut records = vec![];
        for result in self.results.iter_mut().filter(|r| r.outcome == Outcome::Playing) {
            result.outcome = Outcome::Ended;
            result.elapsed_ms = now.saturating_sub(self.started_at.unwrap_or(now));
            result.finished_at = Some(now);
            records.push(result.clone());
        }
        self.finish_if_ready(now);
        Ok(records)
    }

    fn finish_if_ready(&mut self, now: u64) {
        if self.results.iter().all(|r| r.outcome != Outcome::Playing) {
            self.stage = Stage::Finished;
            self.next_round_at = Some(now + INTERMISSION_MS);
        }
    }

    pub fn history(&self, now: u64) -> Option<RoundHistory> {
        (self.stage == Stage::Finished).then(|| RoundHistory {
            round: self.round, topic: self.topic.clone().unwrap_or_default(), hint: self.hint.clone(),
            chooser_id: self.chooser_id.clone().unwrap_or_default(), finished_at: now, results: self.results.clone(),
        })
    }

    pub fn public_view(&self, viewer: &str, now: u64) -> serde_json::Value {
        let
        mut public = serde_json::to_value(self).unwrap();
        if self.stage != Stage::Finished && self.chooser_id.as_deref() != Some(viewer) {
            public["topic"] = serde_json::Value::Null;
        }
        public["server_now"] = now.into
        ();
        public
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn room() -> Room {
        let mut r = Room::new("ABC234".into(), "Test".into(), Player { id: "a".into(), name: "A".into() });
        r.players.push(Player { id: "b".into(), name: "B".into() });
        r.players.push(Player { id: "c".into(), name: "C".into() }); r
    }
    #[test]
    fn full_round_records_time_once_and_hides_answer() {
        let mut r = room(); r.next_round().unwrap();
        let chooser = r.chooser_id.clone().unwrap();
        let others: Vec<_> = r.players.iter().filter(|p| p.id != chooser).map(|p| p.id.clone()).collect();
        r.set_topic(&chooser, "แมว ส้ม", "สัตว์", 1000).unwrap();
        assert!(r.public_view(&others[0], 1200)["topic"].is_null());
        assert!(!r.public_view(&others[0], 1200).as_object().unwrap().contains_key("used_topics"));
        assert!(r.resolve(&others[0], Some("ผิด"), 1500).is_err());
        let record = r.resolve(&others[0], Some(" แมว   ส้ม "), 3500).unwrap();
        assert_eq!(record.elapsed_ms, 2500);
        assert!(r.resolve(&others[0], None, 3600).is_err());
        assert_eq!(r.stage, Stage::Guessing);
        r.resolve(&others[1], None, 5000).unwrap();
        assert_eq!(r.stage, Stage::Finished);
        assert_eq!(r.history(5000).unwrap().results.len(), 2);
        r.next_round().unwrap(); assert_ne!(r.chooser_id, Some(chooser));
    }
    #[test]
    fn normalize_case_unicode_and_whitespace() { assert_eq!(normalize(" Ｃat  DOG "), "cat dog"); }
    #[test]
    fn chooser_and_unstarted_round_cannot_score() {
        let mut r = room(); assert!(r.resolve("a", None, 1000).is_err());
        r.next_round().unwrap(); let c = r.chooser_id.clone().unwrap();
        r.set_topic(&c, "topic", "", 1000).unwrap();
        assert!(r.resolve(&c, None, 2000).is_err());
        let records = r.end(4000).unwrap(); assert!(records.iter().all(|x| x.outcome == Outcome::Ended && x.elapsed_ms == 3000));
    }
    #[test]
    fn next_round_requires_players_and_completed_previous_round() {
        let mut r = room(); r.players.truncate(1); assert!(r.next_round().is_err());
        r = room(); r.next_round().unwrap(); assert!(r.next_round().is_err());
        assert!(r.set_topic("not-the-chooser", "test", "", 1000).is_err());
    }

    #[test]
    fn answer_eligibility_and_original_timestamp_still_apply_after_delayed_verification() {
        let mut r = room();
        assert!(r.can_resolve("a").is_err());
        r.next_round().unwrap();
        let chooser = r.chooser_id.clone().unwrap();
        let others: Vec<_> = r.players.iter().filter(|p| p.id != chooser).map(|p| p.id.clone()).collect();
        r.set_topic(&chooser, "แมว", "", 1000).unwrap();
        assert!(r.can_resolve(&chooser).is_err());
        assert!(r.can_resolve("outsider").is_err());
        assert!(r.can_resolve(&others[0]).is_ok());

        let record = r.resolve(&others[0], Some("แมว"), 1500).unwrap();
        assert_eq!(record.elapsed_ms, 500);
        assert_eq!(record.finished_at, Some(1500));
        assert!(r.can_resolve(&others[0]).is_err());
        r.resolve(&others[1], None, 1600).unwrap();
        assert!(r.can_resolve(&others[1]).is_err());

        let mut ended = room(); ended.next_round().unwrap();
        let chooser = ended.chooser_id.clone().unwrap();
        ended.set_topic(&chooser, "แมว", "", 1000).unwrap();
        let player = ended.results[0].user_id.clone();
        assert!(ended.can_resolve(&player).is_ok());
        ended.end(2000).unwrap();
        assert!(ended.can_resolve(&player).is_err());
        assert!(ended.resolve(&player, Some("แมว"), 1500).is_err());
        assert!(ended.results.iter().all(|r| r.outcome == Outcome::Ended));
    }
}
