//! Runs the bridge program itself, the way the desktop app does: on a port of the app's choosing,
//! open to the app's own pages only, and gone when the app is.

use std::io::{BufRead, BufReader};
use std::net::TcpListener as StdListener;
use std::path::Path;
use std::process::{Child, Command, ExitStatus, Stdio};
use std::sync::mpsc;
use std::time::{Duration, Instant};

use tokio_tungstenite::connect_async;
use tokio_tungstenite::tungstenite::Error as WsError;
use tokio_tungstenite::tungstenite::client::IntoClientRequest;

const PATIENCE: Duration = Duration::from_secs(20);

/// A running bridge that is killed when the test ends, pass or fail.
struct Running {
    child: Child,
    /// Lines the bridge printed on standard output.
    lines: mpsc::Receiver<String>,
    _config_dir: tempfile::TempDir,
}

impl Drop for Running {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

impl Running {
    /// Starts the bridge without Bluetooth and with its own empty config file.
    fn start(args: &[&str], stdin: Stdio) -> Self {
        let config_dir = tempfile::tempdir().unwrap();
        let mut child = Command::new(env!("CARGO_BIN_EXE_bridge"))
            .arg("--no-ble")
            .arg("--config")
            .arg(config_dir.path().join("bridge.toml"))
            .args(args)
            .env("NO_COLOR", "1")
            .stdin(stdin)
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .unwrap();
        let stdout = BufReader::new(child.stdout.take().unwrap());
        let (line_tx, lines) = mpsc::channel();
        std::thread::spawn(move || {
            for line in stdout.lines().map_while(Result::ok) {
                if line_tx.send(line).is_err() {
                    break;
                }
            }
        });
        Self { child, lines, _config_dir: config_dir }
    }

    /// The address from the "READY ws://127.0.0.1:<port>" line, or `None` if the bridge ended
    /// (or the wait ran out) without printing one.
    fn ready_url(&self) -> Option<String> {
        let deadline = Instant::now() + PATIENCE;
        loop {
            let line = self.lines.recv_timeout(deadline.saturating_duration_since(Instant::now())).ok()?;
            if let Some(url) = line.strip_prefix("READY ") {
                return Some(url.to_owned());
            }
        }
    }

    /// How the bridge ended, or `None` if it is still running after `within`.
    fn exit(&mut self, within: Duration) -> Option<ExitStatus> {
        let deadline = Instant::now() + within;
        loop {
            if let Some(status) = self.child.try_wait().unwrap() {
                return Some(status);
            }
            if Instant::now() >= deadline {
                return None;
            }
            std::thread::sleep(Duration::from_millis(20));
        }
    }
}

/// A port nothing is listening on right now.
fn free_port() -> u16 {
    StdListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port()
}

async fn handshake(url: &str, origin: Option<&str>) -> Result<(), WsError> {
    let mut request = url.into_client_request().unwrap();
    if let Some(origin) = origin {
        request.headers_mut().insert("Origin", origin.parse().unwrap());
    }
    connect_async(request).await.map(|_| ())
}

fn refused(result: Result<(), WsError>) -> bool {
    matches!(result, Err(WsError::Http(response)) if response.status() == 403)
}

#[tokio::test]
async fn a_supervised_bridge_announces_itself_serves_its_app_only_and_stops_with_it() {
    let mut bridge = Running::start(&["--supervised", "--port", "0", "--allow-origin", "rivid://app"], Stdio::piped());
    let url = bridge.ready_url().expect("the bridge should print a READY line");
    let port: u16 = url.strip_prefix("ws://127.0.0.1:").expect("a loopback address").parse().expect("a port");
    assert_ne!(port, 0, "the READY line names the port the system chose");

    handshake(&url, Some("rivid://app")).await.unwrap();
    handshake(&url, None).await.unwrap();
    assert!(refused(handshake(&url, Some("http://localhost:5173")).await), "local pages are no longer let in");
    assert!(refused(handshake(&url, Some("http://evil.example")).await));

    assert_eq!(bridge.exit(Duration::from_millis(300)), None, "it keeps running while the app holds its input open");
    drop(bridge.child.stdin.take());
    let status = bridge.exit(PATIENCE).expect("the bridge should stop once the app's end of its input closes");
    assert!(status.success(), "{status}");
    assert!(handshake(&url, None).await.is_err(), "nothing listens on the port afterwards");
}

#[tokio::test]
async fn the_port_asked_for_is_the_port_used() {
    let port = free_port();
    let bridge = Running::start(&["--supervised", "--port", &port.to_string()], Stdio::piped());
    assert_eq!(bridge.ready_url().as_deref(), Some(format!("ws://127.0.0.1:{port}").as_str()));
    // Without --allow-origin the default stands: local pages yes, others no.
    let url = format!("ws://127.0.0.1:{port}");
    handshake(&url, Some("http://localhost:5173")).await.unwrap();
    assert!(refused(handshake(&url, Some("rivid://app")).await));
}

#[test]
fn a_port_already_taken_ends_the_bridge_with_a_failure() {
    let holder = StdListener::bind("127.0.0.1:0").unwrap();
    let port = holder.local_addr().unwrap().port();
    let mut bridge = Running::start(&["--supervised", "--port", &port.to_string()], Stdio::piped());
    let status = bridge.exit(PATIENCE).expect("the bridge should give up");
    assert!(!status.success());
    assert_eq!(bridge.ready_url(), None, "it must not claim to be ready");
}

#[test]
fn a_bad_origin_ends_the_bridge_before_it_listens() {
    let port = free_port();
    let mut bridge = Running::start(&["--port", &port.to_string(), "--allow-origin", "*"], Stdio::null());
    let status = bridge.exit(PATIENCE).expect("the bridge should refuse to start");
    assert!(!status.success());
    assert!(StdListener::bind(("127.0.0.1", port)).is_ok(), "the port was never taken");
}

#[tokio::test]
async fn an_unsupervised_bridge_does_not_mind_closed_input() {
    // As under a process manager or a detached terminal: there is no input to read at all.
    let port = free_port();
    let mut bridge = Running::start(&["--port", &port.to_string()], Stdio::null());
    let url = format!("ws://127.0.0.1:{port}");
    let deadline = Instant::now() + PATIENCE;
    while handshake(&url, None).await.is_err() {
        assert!(Instant::now() < deadline, "the bridge never started listening");
        assert_eq!(bridge.exit(Duration::ZERO), None, "the bridge ended on its own");
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    assert_eq!(bridge.exit(Duration::from_millis(500)), None, "it must keep running");
    assert!(Path::new(env!("CARGO_BIN_EXE_bridge")).exists());
}
