use std::net::Ipv4Addr;
use std::path::PathBuf;
use std::process::ExitCode;
use std::sync::Arc;
use std::time::Duration;

use bridge::{Origins, config_file, parse_origin, serve_with_origins, spawn_config_saver};
use clap::Parser;
use tokio::net::TcpListener;
use tokio::sync::{mpsc, oneshot};
use trainer_core::ble::BleTransport;
use trainer_core::hub::{Hub, Transports};
use trainer_core::sim::SimTransport;
use trainer_core::transport::Transport;

/// Connects trainers and sensors over Bluetooth and serves them to the game over a local WebSocket.
#[derive(Parser)]
#[command(version)]
struct Args {
    /// Port to listen on, on 127.0.0.1 only. 0 lets the system choose a free one.
    #[arg(long, default_value_t = 8765)]
    port: u16,
    /// A web origin that may connect, such as rivid://app. Give it more than once for several.
    /// Replaces the default, which is any http page on localhost or 127.0.0.1.
    #[arg(long, value_name = "ORIGIN", value_parser = parse_origin)]
    allow_origin: Vec<String>,
    /// For an app that starts the bridge itself: print "READY ws://127.0.0.1:<port>" on standard
    /// output once listening, and stop when standard input closes (the app quit or crashed).
    #[arg(long)]
    supervised: bool,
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

impl Args {
    fn origins(&self) -> Origins {
        if self.allow_origin.is_empty() { Origins::default() } else { Origins::Only(self.allow_origin.clone()) }
    }
}

/// Resolves when standard input closes, which is how a supervised bridge learns its app has gone,
/// however the app ended. Whatever the app writes there is ignored.
fn stdin_closed() -> oneshot::Receiver<()> {
    let (closed_tx, closed_rx) = oneshot::channel();
    std::thread::spawn(move || {
        use std::io::{ErrorKind, Read};
        let mut stdin = std::io::stdin().lock();
        let mut buffer = [0_u8; 256];
        loop {
            match stdin.read(&mut buffer) {
                Ok(0) => break,
                Ok(_) => {}
                Err(error) if error.kind() == ErrorKind::Interrupted => {}
                Err(_) => break,
            }
        }
        let _ = closed_tx.send(());
    });
    closed_rx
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

    let origins = args.origins();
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
    // With --port 0 the system chose the port, so ask which one it was.
    let port = listener.local_addr().map_or(args.port, |address| address.port());
    let hub = Hub::spawn(config, Transports { ble, sim: SimTransport::new() });
    spawn_config_saver(&hub, config_path.clone());
    tracing::info!(
        url = %format!("ws://127.0.0.1:{port}"),
        config = %config_path.display(),
        simulator = args.sim,
        origins = ?origins,
        "bridge ready"
    );
    // The app is gone the moment its end of standard input closes. Without --supervised nothing is
    // watching, and this never resolves.
    let app_gone = async {
        if args.supervised {
            // A plain line for the app to read; the log lines around it are for people.
            println!("READY ws://127.0.0.1:{port}");
            let _ = stdin_closed().await;
        } else {
            std::future::pending::<()>().await;
        }
    };

    tokio::select! {
        result = serve_with_origins(listener, hub, origins) => match result {
            Ok(()) => ExitCode::SUCCESS,
            Err(error) => {
                tracing::error!(%error, "the server stopped");
                ExitCode::FAILURE
            }
        },
        _ = tokio::signal::ctrl_c() => ExitCode::SUCCESS,
        () = app_gone => {
            tracing::info!("the app that started the bridge has gone; stopping");
            ExitCode::SUCCESS
        }
    }
}

#[cfg(test)]
mod tests {
    use super::Args;
    use bridge::Origins;
    use clap::Parser;

    #[test]
    fn the_defaults_are_what_the_game_in_a_browser_expects() {
        let args = Args::try_parse_from(["bridge"]).unwrap();
        assert_eq!(args.port, 8765);
        assert!(!args.supervised);
        assert_eq!(args.origins(), Origins::LocalHttp);
    }

    #[test]
    fn port_and_origins_can_be_given() {
        let args = Args::try_parse_from([
            "bridge",
            "--port",
            "49152",
            "--allow-origin",
            "rivid://app",
            "--allow-origin",
            "http://localhost:5173",
            "--supervised",
        ])
        .unwrap();
        assert_eq!(args.port, 49152);
        assert!(args.supervised);
        assert_eq!(args.origins(), Origins::Only(vec!["rivid://app".into(), "http://localhost:5173".into()]));
    }

    #[test]
    fn a_bad_origin_or_port_is_refused_at_start() {
        for bad in [["--allow-origin", "*"], ["--allow-origin", "rivid://app/"], ["--port", "70000"], ["--port", "-1"]] {
            assert!(Args::try_parse_from(["bridge"].into_iter().chain(bad)).is_err(), "{bad:?}");
        }
    }
}
