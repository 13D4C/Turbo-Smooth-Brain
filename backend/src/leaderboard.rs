use std::{collections::HashMap, future::Future, sync::Arc};
use serde::Serialize;
use tokio::sync::Mutex;
use crate::{error::ApiError, game::{Outcome, ResultRecord, Room}};

#[derive(Clone, Default, Debug, Serialize)]
pub struct Score {
    pub user_id: String, pub name: String, pub total_ms: u64,
    pub surrenders: u32, pub solved: u32, pub rounds: u32,
}

pub fn summarize(room: &Room, records: Vec<ResultRecord>) -> Vec<Score> {
    let mut scores: HashMap<String, Score> = room.players.iter().map(|player| (player.id.clone(), Score {
        user_id: player.id.clone(), name: player.name.clone(), ..Default::default()
    })).collect();
    for record in records {
        let score = scores.entry(record.user_id.clone()).or_insert_with(|| Score {
            user_id: record.user_id.clone(), name: record.name.clone(), ..Default::default()
        });
        score.total_ms += record.elapsed_ms; score.rounds += 1;
        score.surrenders += u32::from(record.outcome == Outcome::Surrendered);
        score.solved += u32::from(record.outcome == Outcome::Solved);
    }
    let mut scores: Vec<_> = scores.into_values().collect();
    scores.sort_by(|a, b| b.total_ms.cmp(&a.total_ms).then(b.surrenders.cmp(&a.surrenders)).then(a.user_id.cmp(&b.user_id)));
    scores
}

struct CachedScores { revision: u64, scores: Vec<Score> }
struct RoomEntry { used: u64, value: Arc<Mutex<Option<CachedScores>>> }
#[derive(Default)]
struct CacheState { sequence: u64, rooms: HashMap<String, RoomEntry> }


#[derive(Default)]
pub struct LeaderboardCache { state: Mutex<CacheState> }
const MAX_ROOMS: usize = 128;

impl LeaderboardCache {
    pub async fn get_or_load<F, Fut>(&self, code: &str, revision: u64, load: F) -> Result<Vec<Score>, ApiError>
    where F: FnOnce() -> Fut, Fut: Future<Output = Result<Vec<Score>, ApiError>> {
        let value = {
            let mut state = self.state.lock().await;
            state.sequence = state.sequence.wrapping_add(1);
            let used = state.sequence;
            if !state.rooms.contains_key(code) && state.rooms.len() >= MAX_ROOMS {
                if let Some(oldest) = state.rooms.iter().min_by_key(|(_, entry)| entry.used).map(|(code, _)| code.clone()) {
                    state.rooms.remove(&oldest);
                }
            }
            let entry = state.rooms.entry(code.to_owned()).or_insert_with(|| RoomEntry { used, value: Arc::new(Mutex::new(None)) });
            entry.used = used;
            entry.value.clone()
        };
        let mut cached = value.lock().await;
        if let Some(hit) = cached.as_ref().filter(|hit| hit.revision == revision) { return Ok(hit.scores.clone()); }
        let scores = load().await?;

        if cached.as_ref().is_none_or(|hit| revision >= hit.revision) {
            *cached = Some(CachedScores { revision, scores: scores.clone() });
        }
        Ok(scores)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};

    #[tokio::test]
    async fn concurrent_requests_share_one_load_and_new_revisions_reload() {
        let cache = Arc::new(LeaderboardCache::default());
        let calls = Arc::new(AtomicUsize::new(0));
        let mut tasks = vec![];
        for _ in 0..12 {
            let cache = cache.clone(); let calls = calls.clone();
            tasks.push(tokio::spawn(async move { cache.get_or_load("ABC234", 1, || async {
                calls.fetch_add(1, Ordering::SeqCst);
                tokio::time::sleep(std::time::Duration::from_millis(10)).await;
                Ok(vec![Score::default()])
            }).await.unwrap() }));
        }
        for task in tasks { assert_eq!(task.await.unwrap().len(), 1); }
        assert_eq!(calls.load(Ordering::SeqCst), 1);
        cache.get_or_load("ABC234", 2, || async { calls.fetch_add(1, Ordering::SeqCst); Ok(vec![]) }).await.unwrap();
        assert_eq!(calls.load(Ordering::SeqCst), 2);
    }

    #[tokio::test]
    async fn failed_loads_are_not_cached_and_old_revisions_do_not_poison_new_ones() {
        let cache = LeaderboardCache::default();
        assert!(cache.get_or_load("ABC234", 1, || async { Err(ApiError::internal("test")) }).await.is_err());
        cache.get_or_load("ABC234", 2, || async { Ok(vec![Score { total_ms: 20, ..Default::default() }]) }).await.unwrap();
        cache.get_or_load("ABC234", 1, || async { Ok(vec![Score { total_ms: 10, ..Default::default() }]) }).await.unwrap();
        let result = cache.get_or_load("ABC234", 2, || async { panic!("should use cached revision 2") }).await.unwrap();
        assert_eq!(result[0].total_ms, 20);
    }

    #[tokio::test]
    async fn cache_is_bounded_and_keeps_recently_used_rooms() {
        let cache = LeaderboardCache::default();
        for index in 0..MAX_ROOMS { cache.get_or_load(&index.to_string(), 1, || async { Ok(vec![]) }).await.unwrap(); }
        cache.get_or_load("0", 1, || async { panic!("cache hit") }).await.unwrap();
        cache.get_or_load("new", 1, || async { Ok(vec![]) }).await.unwrap();
        let state = cache.state.lock().await;
        assert_eq!(state.rooms.len(), MAX_ROOMS);
        assert!(state.rooms.contains_key("0"));
        assert!(!state.rooms.contains_key("1"));
    }
}
