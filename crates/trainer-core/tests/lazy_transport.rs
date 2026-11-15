//! A transport whose start-up may take a long time, or never finish, must not block its users.

use std::sync::Arc;
use std::time::Duration;

use tokio::sync::{mpsc, oneshot};
use trainer_core::sim::{SIM_TRAINER_ID, SimTransport};
use trainer_core::transport::{LazyTransport, Transport, TransportError};

const NOT_READY: &str = "Bluetooth is still starting";

type Init = Result<Arc<dyn Transport>, TransportError>;

/// A lazy transport whose start-up finishes when the returned sender is used.
fn pending() -> (Arc<LazyTransport>, oneshot::Sender<Init>) {
    let (finish, finished) = oneshot::channel::<Init>();
    let lazy = LazyTransport::start(
        async move { finished.await.unwrap_or(Err(TransportError::Failed("start-up was dropped".into()))) },
        NOT_READY,
    );
    (lazy, finish)
}

async fn scan_count(transport: &dyn Transport) -> Result<usize, TransportError> {
    let (tx, mut rx) = mpsc::channel(8);
    transport.scan(Duration::from_secs(1), tx).await?;
    let mut count = 0;
    while rx.recv().await.is_some() {
        count += 1;
    }
    Ok(count)
}

#[tokio::test(start_paused = true)]
async fn requests_fail_fast_while_start_up_is_still_running() {
    let (lazy, _finish) = pending();
    assert_eq!(scan_count(lazy.as_ref()).await, Err(TransportError::Unavailable(NOT_READY.into())));
    assert!(matches!(lazy.connect(SIM_TRAINER_ID).await, Err(TransportError::Unavailable(_))));
}

#[tokio::test(start_paused = true)]
async fn requests_work_once_start_up_finishes() {
    let (lazy, finish) = pending();
    let ready: Arc<dyn Transport> = SimTransport::new();
    assert!(finish.send(Ok(ready)).is_ok());
    lazy.wait_ready(Duration::from_secs(1)).await.unwrap();
    assert_eq!(scan_count(lazy.as_ref()).await, Ok(3));
    assert!(lazy.connect(SIM_TRAINER_ID).await.is_ok());
}

#[tokio::test(start_paused = true)]
async fn a_failed_start_up_reports_its_own_error() {
    let (lazy, finish) = pending();
    assert!(finish.send(Err(TransportError::Unavailable("no Bluetooth adapter found".into()))).is_ok());
    let expected = TransportError::Unavailable("no Bluetooth adapter found".into());
    assert_eq!(lazy.wait_ready(Duration::from_secs(1)).await, Err(expected.clone()));
    assert_eq!(scan_count(lazy.as_ref()).await, Err(expected));
}

#[tokio::test(start_paused = true)]
async fn waiting_gives_up_after_the_timeout() {
    let (lazy, _finish) = pending();
    let started = tokio::time::Instant::now();
    let result = lazy.wait_ready(Duration::from_secs(30)).await;
    assert_eq!(result, Err(TransportError::Unavailable(NOT_READY.into())));
    assert_eq!(started.elapsed(), Duration::from_secs(30));
}
