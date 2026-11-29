use crate::{answer_judge::AnswerJudge, leaderboard::LeaderboardCache, media::Silo, store::Store};
use std::{collections::HashMap, net::IpAddr, sync::Arc};
use tokio::sync::{Mutex, Semaphore};

#[derive(Clone)]
pub(crate) struct App {
    pub(crate) db: Store,
    pub(crate) media: Silo,
    pub(crate) image_jobs: Arc<Semaphore>,
    pub(crate) leaderboards: Arc<LeaderboardCache>,
    pub(crate) auth_attempts: Arc<Mutex<HashMap<IpAddr, (u64, u32)>>>,
    pub(crate) answer_judge: Arc<AnswerJudge>,
}

impl App {
    pub(crate) async fn connect() -> Result<Self, Box<dyn std::error::Error>> {
        let db = Store::connect().await?;
        let media = Silo::connect().await?;
        let answer_judge = Arc::new(AnswerJudge::from_env()?);
        Ok(Self {
            db,
            media,
            answer_judge,
            image_jobs: Arc::new(Semaphore::new(2)),
            leaderboards: Arc::new(LeaderboardCache::default()),
            auth_attempts: Arc::new(Mutex::new(HashMap::new())),
        })
    }
}
