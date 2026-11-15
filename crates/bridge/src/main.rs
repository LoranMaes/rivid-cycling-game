use std::net::Ipv4Addr;
use std::path::PathBuf;
use std::process::ExitCode;

use bridge::{config_file, serve, spawn_config_saver};
use clap::Parser;
use tokio::net::TcpListener;
use trainer_core::hub::{Hub, Transports};
use trainer_core::sim::SimTransport;

/// Connects trainers and sensors over Bluetooth and serves them to the game over a local WebSocket.
#[derive(Parser)]
#[command(version)]
struct Args {
    /// Port to listen on, on 127.0.0.1 only.
    #[arg(long, default_value_t = 8765)]
    port: u16,
    /// Start with the simulated trainer and heart-rate strap connected.
    #[arg(long)]
    sim: bool,
    /// Do not use Bluetooth at all.
    #[arg(long)]
    no_ble: bool,
    /// Config file to use instead of the per-user default.
    #[arg(long)]
    config: Option<PathBuf>,
}

#[tokio::main]
async fn main() -> ExitCode {
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env().unwrap_or_else(|_| "info".into()),
        )
        .init();
    let args = Args::parse();

    let config_path = args.config.unwrap_or_else(config_file::default_path);
    let mut config = config_file::load(&config_path);
    config.simulator_mode = args.sim;

    let ble = None;
    if !args.no_ble {
        tracing::warn!("Bluetooth support is not built yet; only simulated devices are available");
    }

    let listener = match TcpListener::bind((Ipv4Addr::LOCALHOST, args.port)).await {
        Ok(listener) => listener,
        Err(error) => {
            tracing::error!(port = args.port, %error, "cannot listen; is another bridge already running?");
            return ExitCode::FAILURE;
        }
    };
    let hub = Hub::spawn(config, Transports { ble, sim: SimTransport::new() });
    spawn_config_saver(&hub, config_path.clone());
    tracing::info!(
        url = %format!("ws://127.0.0.1:{}", args.port),
        config = %config_path.display(),
        simulator = args.sim,
        "bridge ready"
    );

    tokio::select! {
        result = serve(listener, hub) => match result {
            Ok(()) => ExitCode::SUCCESS,
            Err(error) => {
                tracing::error!(%error, "the server stopped");
                ExitCode::FAILURE
            }
        },
        _ = tokio::signal::ctrl_c() => ExitCode::SUCCESS,
    }
}
