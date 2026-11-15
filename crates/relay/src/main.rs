use std::net::{IpAddr, Ipv4Addr, SocketAddr};
use std::process::ExitCode;

use clap::Parser;
use relay::{Config, DEFAULT_ALLOWED_ORIGINS, serve};
use tokio::net::TcpListener;

/// Lets riders who share a room code see each other, chat, and set up voice calls.
#[derive(Parser)]
#[command(version)]
struct Args {
    /// Port to listen on. 0 picks a free one; the "relay ready" line says which.
    #[arg(long, env = "RELAY_PORT", default_value_t = 8787)]
    port: u16,
    /// Address to listen on. The default only accepts connections from this machine.
    #[arg(long, env = "RELAY_BIND", default_value_t = IpAddr::V4(Ipv4Addr::LOCALHOST))]
    bind: IpAddr,
    /// A web origin that may connect, such as https://ride.example. Repeat the flag or separate
    /// with commas; `*` allows any. Replaces the default list.
    #[arg(long = "allow-origin", env = "RELAY_ALLOWED_ORIGINS", value_delimiter = ',', default_values = DEFAULT_ALLOWED_ORIGINS)]
    allow_origin: Vec<String>,
    /// Rooms that may exist at once. Each holds up to 16 riders.
    #[arg(long, env = "RELAY_MAX_ROOMS", default_value_t = 64)]
    max_rooms: usize,
}

/// Resolves on Ctrl-C, and on the TERM signal a host sends to stop a service.
async fn stop_requested() {
    #[cfg(unix)]
    {
        use tokio::signal::unix::{SignalKind, signal};
        if let Ok(mut terminate) = signal(SignalKind::terminate()) {
            tokio::select! {
                _ = tokio::signal::ctrl_c() => {}
                _ = terminate.recv() => {}
            }
            return;
        }
    }
    let _ = tokio::signal::ctrl_c().await;
}

#[tokio::main]
async fn main() -> ExitCode {
    tracing_subscriber::fmt()
        .with_env_filter(tracing_subscriber::EnvFilter::try_from_default_env().unwrap_or_else(|_| "info".into()))
        .init();
    let args = Args::parse();

    let listener = match TcpListener::bind(SocketAddr::new(args.bind, args.port)).await {
        Ok(listener) => listener,
        Err(error) => {
            tracing::error!(bind = %args.bind, port = args.port, %error, "cannot listen; is another relay already running?");
            return ExitCode::FAILURE;
        }
    };
    let address = listener.local_addr().unwrap_or_else(|_| SocketAddr::new(args.bind, args.port));
    let defaults = Config::default();
    let config = Config {
        allowed_origins: args.allow_origin,
        max_rooms: args.max_rooms,
        // Room for every seat, and as many again for connections that have not joined yet.
        max_connections: args.max_rooms.saturating_mul(32).max(defaults.max_connections),
        ..defaults
    };
    tracing::info!(url = %format!("ws://{address}"), origins = ?config.allowed_origins, max_rooms = config.max_rooms, "relay ready");
    if !args.bind.is_loopback() {
        tracing::warn!("listening beyond this machine without encryption: put a TLS-terminating proxy in front before riders connect over the internet");
    }

    match serve(listener, config, stop_requested()).await {
        Ok(()) => ExitCode::SUCCESS,
        Err(error) => {
            tracing::error!(%error, "the relay stopped");
            ExitCode::FAILURE
        }
    }
}
