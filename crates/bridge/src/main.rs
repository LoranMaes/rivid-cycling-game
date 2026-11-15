use std::net::Ipv4Addr;
use std::path::PathBuf;
use std::process::ExitCode;
use std::sync::Arc;
use std::time::Duration;

use bridge::{config_file, serve, spawn_config_saver};
use clap::Parser;
use tokio::net::TcpListener;
use tokio::sync::mpsc;
use trainer_core::ble::BleTransport;
use trainer_core::hub::{Hub, Transports};
use trainer_core::sim::SimTransport;
use trainer_core::transport::Transport;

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
    /// Scan for trainers and sensors for 10 seconds, print what was found, and exit.
    #[arg(long)]
    scan: bool,
}

/// Prints every fitness device in range. A quick way to check Bluetooth access without the game.
async fn scan_and_print() -> ExitCode {
    let ble = BleTransport::lazy();
    println!("Opening Bluetooth. If macOS asks for permission, choose Allow.");
    if let Err(error) = ble.wait_ready(Duration::from_secs(20)).await {
        eprintln!("{error}");
        return ExitCode::FAILURE;
    }
    println!("Scanning for 10 seconds...");
    let (found_tx, mut found_rx) = mpsc::channel(32);
    let scan = tokio::spawn(async move { ble.scan(Duration::from_secs(10), found_tx).await });
    let mut count = 0;
    while let Some(device) = found_rx.recv().await {
        count += 1;
        let signal = device.rssi.map_or("   ?".to_owned(), |rssi| format!("{rssi:>4}"));
        let services: Vec<String> = device.services.iter().map(|service| format!("{service:?}")).collect();
        println!("{}  {signal} dBm  {:<28} {}", device.id, device.name, services.join(", "));
    }
    match scan.await {
        Ok(Ok(())) => {
            println!("{count} device(s) found.");
            if count == 0 {
                println!("Nothing in range. Wake the trainer, and close other apps that may hold it.");
            }
            ExitCode::SUCCESS
        }
        Ok(Err(error)) => {
            eprintln!("{error}");
            ExitCode::FAILURE
        }
        Err(error) => {
            eprintln!("the scan stopped unexpectedly: {error}");
            ExitCode::FAILURE
        }
    }
}

#[tokio::main]
async fn main() {
    let code = run().await;
    // Exit at once: a Bluetooth start-up still waiting on the system must not keep the process alive.
    std::process::exit(if code == ExitCode::SUCCESS { 0 } else { 1 });
}

async fn run() -> ExitCode {
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env().unwrap_or_else(|_| "info".into()),
        )
        .init();
    let args = Args::parse();
    if args.scan {
        return scan_and_print().await;
    }

    let config_path = args.config.unwrap_or_else(config_file::default_path);
    let mut config = config_file::load(&config_path);
    config.simulator_mode = args.sim;

    // Bluetooth opens in the background, so the game can connect to the bridge straight away.
    let ble: Option<Arc<dyn Transport>> = if args.no_ble { None } else { Some(BleTransport::lazy()) };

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
