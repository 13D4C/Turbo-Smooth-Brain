mod answer_judge;
mod auth;
mod clock;
mod comments;
mod error;
mod game;
mod leaderboard;
mod media;
mod rooms;
mod rounds;
mod routes;
mod state;
mod store;

use state::App;
use std::net::SocketAddr;

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| "info,tower_http=info".into()),
        )
        .init();
    let app = routes::router(App::connect().await?);
    let addr = std::env::var("BIND_ADDRESS").unwrap_or("0.0.0.0:3000".into());
    let listener = tokio::net::TcpListener::bind(&addr).await?;
    tracing::info!(%addr, "Turbo Smooth Brain API is ready");
    axum::serve(
        listener,
        app.into_make_service_with_connect_info::<SocketAddr>(),
    )
    .with_graceful_shutdown(async {
        let _ = tokio::signal::ctrl_c().await;
    })
    .await?;
    Ok(())
}
