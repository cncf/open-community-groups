//! Prometheus metrics instrumentation and dedicated internal `/metrics` listener.
//!
//! When configured via `metrics.addr`, this module installs a process-wide
//! Prometheus recorder and serves `/metrics` on a separate internal listener
//! that is never mounted on the public application router. When `metrics.addr`
//! is omitted, no recorder is installed and all recording helpers become
//! no-ops.

use std::{
    borrow::Cow,
    net::SocketAddr,
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
    },
    time::{Duration, SystemTime, UNIX_EPOCH},
};

use anyhow::{Context, Result};
use axum::{
    Router,
    extract::State,
    http::{Method, StatusCode, header::CONTENT_TYPE},
    response::IntoResponse,
    routing::get,
};
use deadpool_postgres::Status as PoolStatus;
use metrics::{
    Unit, counter, describe_counter, describe_gauge, describe_histogram, gauge, histogram,
};
use metrics_exporter_prometheus::{Matcher, PrometheusBuilder, PrometheusHandle};
use tokio::{
    net::TcpListener,
    task::JoinHandle,
    time::{MissedTickBehavior, timeout},
};
use tokio_util::sync::CancellationToken;
use tracing::{error, info, warn};

use crate::types::workers::{QueueHealth, WorkerQueueHealth};

#[cfg(test)]
mod tests;

/// Histogram buckets (seconds) for database connection pool checkout wait latency.
const DB_POOL_WAIT_DURATION_BUCKETS: &[f64] = &[
    0.0005, 0.001, 0.0025, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1.0, 5.0,
];

/// Histogram buckets (seconds) for HTTP request handling latency.
const HTTP_REQUEST_DURATION_BUCKETS: &[f64] = &[
    0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1.0, 2.5, 5.0, 10.0,
];

/// Counter tracking dropped activity tracker events and UTM attributions.
const METRIC_ACTIVITY_TRACKER_DROPS_TOTAL: &str = "ocg_activity_tracker_drops_total";

/// Gauge reporting currently available database pool connections.
const METRIC_DB_POOL_AVAILABLE: &str = "ocg_db_pool_available";

/// Counter tracking failed database pool connection checkouts.
const METRIC_DB_POOL_CHECKOUT_ERRORS_TOTAL: &str = "ocg_db_pool_checkout_errors_total";

/// Gauge reporting the configured maximum database pool size.
const METRIC_DB_POOL_MAX_SIZE: &str = "ocg_db_pool_max_size";

/// Gauge reporting the current number of open connections in the database pool.
const METRIC_DB_POOL_SIZE: &str = "ocg_db_pool_size";

/// Histogram recording database pool connection checkout wait latency in seconds.
const METRIC_DB_POOL_WAIT_DURATION_SECONDS: &str = "ocg_db_pool_wait_duration_seconds";

/// Gauge reporting tasks currently waiting for a database pool connection.
const METRIC_DB_POOL_WAITING: &str = "ocg_db_pool_waiting";

/// Histogram recording HTTP request duration in seconds by method and matched route.
const METRIC_HTTP_REQUEST_DURATION_SECONDS: &str = "ocg_http_request_duration_seconds";

/// Counter tracking completed HTTP requests by method, matched route, and status code.
const METRIC_HTTP_REQUESTS_TOTAL: &str = "ocg_http_requests_total";

/// Counter tracking rate-limit verdicts by limit and verdict outcome.
const METRIC_RATE_LIMIT_VERDICTS_TOTAL: &str = "ocg_rate_limit_verdicts_total";

/// Counter tracking background workers that returned before graceful shutdown.
const METRIC_WORKER_EARLY_RETURNS_TOTAL: &str = "ocg_worker_early_returns_total";

/// Gauge reporting background worker instances that exhausted their restart budget.
const METRIC_WORKER_EXHAUSTED: &str = "ocg_worker_exhausted";

/// Counter tracking background worker panics by worker name.
const METRIC_WORKER_PANICS_TOTAL: &str = "ocg_worker_panics_total";

/// Gauge reporting the Unix timestamp of the last successful queue-health snapshot.
const METRIC_WORKER_QUEUE_HEALTH_LAST_SUCCESS_TIMESTAMP_SECONDS: &str =
    "ocg_worker_queue_health_last_success_timestamp_seconds";

/// Gauge reporting worker queue and reconciliation backlog counts by queue and status.
const METRIC_WORKER_QUEUE_JOBS: &str = "ocg_worker_queue_jobs";

/// Gauge reporting the age in seconds of the oldest pending job in a durable queue.
const METRIC_WORKER_QUEUE_OLDEST_PENDING_AGE_SECONDS: &str =
    "ocg_worker_queue_oldest_pending_age_seconds";

/// Gauge reporting currently running instances of each named background worker.
const METRIC_WORKER_RUNNING: &str = "ocg_worker_running";

/// Maximum time granted for in-flight scrapes to finish during metrics server shutdown.
const METRICS_SHUTDOWN_GRACE_PERIOD: Duration = Duration::from_secs(5);

/// Content type for Prometheus text exposition format.
const PROMETHEUS_CONTENT_TYPE: &str = "text/plain; version=0.0.4; charset=utf-8";

/// Cadence for draining internal Prometheus recorder buffers between scrapes.
const UPKEEP_INTERVAL: Duration = Duration::from_secs(5);

/// Tracks whether a process-wide Prometheus recorder has been installed.
static METRICS_ENABLED: AtomicBool = AtomicBool::new(false);

/// Callback returning the live database pool status on scrape.
pub(crate) type PoolStatusFn = Arc<dyn Fn() -> PoolStatus + Send + Sync>;

/// Handle for the dedicated internal Prometheus metrics listener and upkeep loop.
pub(crate) struct MetricsServer {
    /// Token cancelling the internal HTTP listener and upkeep task.
    cancellation_token: CancellationToken,
    /// Bound socket address of the running internal metrics listener.
    #[cfg(test)]
    local_addr: SocketAddr,
    /// Task running the internal `/metrics` HTTP server.
    server_task: JoinHandle<()>,
    /// Task periodically running recorder upkeep.
    upkeep_task: JoinHandle<()>,
}

impl MetricsServer {
    /// Stops the internal metrics listener and upkeep loop within a bounded grace period.
    pub(crate) async fn shutdown(self) {
        self.shutdown_with_grace_period(METRICS_SHUTDOWN_GRACE_PERIOD).await;
    }

    /// Installs the Prometheus recorder, binds the internal listener, and starts serving `/metrics`.
    ///
    /// Binding happens eagerly so a busy or unusable address fails server
    /// startup immediately instead of failing in a background task.
    pub(crate) async fn start(addr: SocketAddr, pool_status: PoolStatusFn) -> Result<Self> {
        // Install the process-wide recorder and register metric metadata before serving
        let handle = install_recorder()?;

        // Bind and launch the internal `/metrics` listener and upkeep loop
        Self::start_with_handle(addr, handle, pool_status).await
    }

    /// Stops the listener and upkeep task, aborting stalled scrapes after `grace_period`.
    async fn shutdown_with_grace_period(mut self, grace_period: Duration) {
        // Signal graceful shutdown to both tasks
        self.cancellation_token.cancel();

        // Wait for active scrapes to finish within the grace period, aborting if stalled
        if timeout(grace_period, &mut self.server_task).await.is_err() {
            warn!(
                grace_period_secs = grace_period.as_secs(),
                "metrics server did not stop within the grace period; aborting it"
            );
            self.server_task.abort();
            let _ = self.server_task.await;
        }

        // Wait for the periodic upkeep loop to exit
        let _ = self.upkeep_task.await;
    }

    /// Binds `addr` and launches the `/metrics` server and upkeep loop using `handle`.
    async fn start_with_handle(
        addr: SocketAddr,
        handle: PrometheusHandle,
        pool_status: PoolStatusFn,
    ) -> Result<Self> {
        // Bind the dedicated internal listener before spawning background tasks
        let listener = TcpListener::bind(addr)
            .await
            .with_context(|| format!("error binding metrics listener to '{addr}'"))?;
        let local_addr = listener
            .local_addr()
            .context("error reading bound metrics listener address")?;

        // Build the internal-only router that refreshes pool gauges on every scrape
        let router = build_metrics_router(handle.clone(), pool_status);
        let cancellation_token = CancellationToken::new();

        // Start periodic recorder upkeep so buffers drain even between scrapes
        let upkeep_token = cancellation_token.clone();
        let upkeep_task = tokio::spawn(async move {
            let mut interval = tokio::time::interval(UPKEEP_INTERVAL);
            interval.set_missed_tick_behavior(MissedTickBehavior::Skip);
            loop {
                tokio::select! {
                    biased;
                    () = upkeep_token.cancelled() => break,
                    _ = interval.tick() => handle.run_upkeep(),
                }
            }
        });

        // Serve `/metrics` until shutdown is requested
        let server_token = cancellation_token.clone();
        let server_task = tokio::spawn(async move {
            if let Err(err) = axum::serve(listener, router)
                .with_graceful_shutdown(server_token.cancelled_owned())
                .await
            {
                error!(error = %format_args!("{err:#}"), "metrics server error");
            }
        });

        // Log the active internal listener address
        info!(addr = %local_addr, "metrics server listening");

        Ok(Self {
            cancellation_token,
            #[cfg(test)]
            local_addr,
            server_task,
            upkeep_task,
        })
    }
}

/// Shared state for the internal `/metrics` endpoint.
#[derive(Clone)]
struct MetricsState {
    /// Prometheus handle used to render exposition output.
    handle: PrometheusHandle,
    /// Callback returning the live database pool status on scrape.
    pool_status: PoolStatusFn,
}

/// Builds an isolated Prometheus recorder configured with the production buckets and metadata.
#[cfg(test)]
pub(crate) fn build_test_recorder() -> metrics_exporter_prometheus::PrometheusRecorder {
    let recorder = build_prometheus_builder()
        .expect("test Prometheus builder to succeed")
        .build_recorder();
    metrics::with_local_recorder(&recorder, describe_metrics);
    recorder
}

/// Initializes the activity tracker drop counters so zero-valued series exist at startup.
pub(crate) fn init_activity_tracker_metrics() {
    counter!(METRIC_ACTIVITY_TRACKER_DROPS_TOTAL, "kind" => "event").increment(0);
    counter!(METRIC_ACTIVITY_TRACKER_DROPS_TOTAL, "kind" => "utm_attribution").increment(0);
}

/// Returns whether metrics recording is active for the current execution.
#[cfg(test)]
pub(crate) fn is_enabled() -> bool {
    true
}

/// Returns whether metrics recording is active for the current execution.
#[cfg(not(test))]
pub(crate) fn is_enabled() -> bool {
    METRICS_ENABLED.load(Ordering::Relaxed)
}

/// Records one dropped activity tracker event.
pub(crate) fn record_activity_tracker_dropped_event() {
    counter!(METRIC_ACTIVITY_TRACKER_DROPS_TOTAL, "kind" => "event").increment(1);
}

/// Records one dropped activity tracker UTM attribution.
pub(crate) fn record_activity_tracker_dropped_utm_attribution() {
    counter!(METRIC_ACTIVITY_TRACKER_DROPS_TOTAL, "kind" => "utm_attribution").increment(1);
}

/// Records database pool checkout wait latency and failure count.
pub(crate) fn record_db_pool_checkout(duration: Duration, succeeded: bool) {
    histogram!(METRIC_DB_POOL_WAIT_DURATION_SECONDS).record(duration.as_secs_f64());
    if !succeeded {
        counter!(METRIC_DB_POOL_CHECKOUT_ERRORS_TOTAL).increment(1);
    }
}

/// Updates the database pool size, availability, and waiter gauges.
pub(crate) fn record_db_pool_status(status: PoolStatus) {
    gauge!(METRIC_DB_POOL_AVAILABLE).set(count_as_f64(status.available));
    gauge!(METRIC_DB_POOL_MAX_SIZE).set(count_as_f64(status.max_size));
    gauge!(METRIC_DB_POOL_SIZE).set(count_as_f64(status.size));
    gauge!(METRIC_DB_POOL_WAITING).set(count_as_f64(status.waiting));
}

/// Records one completed HTTP request's count and duration using bounded labels.
pub(crate) fn record_http_request(
    method: &Method,
    matched_path: String,
    status: StatusCode,
    duration: Duration,
) {
    let method_label = canonical_http_method(method);
    let status_label = status_code_label(status);

    counter!(
        METRIC_HTTP_REQUESTS_TOTAL,
        "method" => method_label,
        "path" => matched_path.clone(),
        "status" => status_label,
    )
    .increment(1);
    histogram!(
        METRIC_HTTP_REQUEST_DURATION_SECONDS,
        "method" => method_label,
        "path" => matched_path,
    )
    .record(duration.as_secs_f64());
}

/// Records one rate-limit verdict under the named limit.
pub(crate) fn record_rate_limit_verdict(limit: &'static str, verdict: &'static str) {
    // Skip dynamic label-key construction when no metrics recorder is installed
    if !is_enabled() {
        return;
    }

    counter!(
        METRIC_RATE_LIMIT_VERDICTS_TOTAL,
        "limit" => limit,
        "verdict" => verdict,
    )
    .increment(1);
}

/// Records a background worker that returned before shutdown was requested.
pub(crate) fn record_worker_early_return(worker: &'static str) {
    counter!(METRIC_WORKER_EARLY_RETURNS_TOTAL, "worker" => worker).increment(1);
}

/// Updates the exhausted instance gauge for a named background worker.
pub(crate) fn record_worker_exhausted(worker: &'static str, exhausted: usize) {
    gauge!(METRIC_WORKER_EXHAUSTED, "worker" => worker).set(count_as_f64(exhausted));
}

/// Records a background worker panic.
pub(crate) fn record_worker_panic(worker: &'static str) {
    counter!(METRIC_WORKER_PANICS_TOTAL, "worker" => worker).increment(1);
}

/// Updates all worker queue and reconciliation backlog gauges from one snapshot.
pub(crate) fn record_worker_queue_health(health: &WorkerQueueHealth) {
    // Record durable job queues and dead-letter counts
    record_durable_queue("badge_award_jobs", &health.badge_award_jobs);
    record_durable_queue("notifications", &health.notifications);
    record_durable_queue("payment_jobs", &health.payment_jobs);

    // Record meeting synchronization and auto-end backlogs
    gauge!(
        METRIC_WORKER_QUEUE_JOBS,
        "queue" => "meetings_auto_end",
        "status" => "pending",
    )
    .set(i64_as_f64(health.meetings.auto_end_pending));
    gauge!(
        METRIC_WORKER_QUEUE_JOBS,
        "queue" => "meetings_auto_end",
        "status" => "processing",
    )
    .set(i64_as_f64(health.meetings.auto_end_processing));
    gauge!(
        METRIC_WORKER_QUEUE_JOBS,
        "queue" => "meetings_out_of_sync",
        "status" => "pending",
    )
    .set(i64_as_f64(health.meetings.out_of_sync_pending));
    gauge!(
        METRIC_WORKER_QUEUE_JOBS,
        "queue" => "meetings_out_of_sync",
        "status" => "processing",
    )
    .set(i64_as_f64(health.meetings.out_of_sync_processing));

    // Record overdue enrollment holds
    gauge!(
        METRIC_WORKER_QUEUE_JOBS,
        "queue" => "enrollment_admission_offers",
        "status" => "overdue",
    )
    .set(i64_as_f64(health.enrollment.overdue_admission_offers));
    gauge!(
        METRIC_WORKER_QUEUE_JOBS,
        "queue" => "enrollment_checkout_holds",
        "status" => "overdue",
    )
    .set(i64_as_f64(health.enrollment.overdue_checkout_holds));

    // Record snapshot freshness so alerts can detect stalled queue-health reads
    let timestamp_secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0.0, |duration| duration.as_secs_f64());
    gauge!(METRIC_WORKER_QUEUE_HEALTH_LAST_SUCCESS_TIMESTAMP_SECONDS).set(timestamp_secs);
}

/// Initializes counter and gauge series for a newly registered worker.
pub(crate) fn record_worker_registered(worker: &'static str, running: usize, exhausted: usize) {
    counter!(METRIC_WORKER_EARLY_RETURNS_TOTAL, "worker" => worker).increment(0);
    counter!(METRIC_WORKER_PANICS_TOTAL, "worker" => worker).increment(0);
    record_worker_exhausted(worker, exhausted);
    record_worker_running(worker, running);
}

/// Updates the running instance gauge for a named background worker.
pub(crate) fn record_worker_running(worker: &'static str, running: usize) {
    gauge!(METRIC_WORKER_RUNNING, "worker" => worker).set(count_as_f64(running));
}

/// Polls a future with `recorder` installed as the thread-local metrics recorder on every poll.
#[cfg(test)]
pub(crate) fn with_local_recorder_future<'a, F, R>(
    recorder: &'a R,
    future: F,
) -> impl std::future::Future<Output = F::Output> + 'a
where
    F: std::future::Future + 'a,
    R: metrics::Recorder,
{
    let mut future = Box::pin(future);
    std::future::poll_fn(move |cx| {
        metrics::with_local_recorder(recorder, || future.as_mut().poll(cx))
    })
}

// Helpers.

/// Builds the internal `/metrics` Axum router.
fn build_metrics_router(handle: PrometheusHandle, pool_status: PoolStatusFn) -> Router {
    let state = MetricsState {
        handle,
        pool_status,
    };

    Router::new().route("/metrics", get(render_metrics)).with_state(state)
}

/// Configures the Prometheus recorder builder with explicit histogram buckets.
fn build_prometheus_builder() -> Result<PrometheusBuilder> {
    PrometheusBuilder::new()
        .set_buckets_for_metric(
            Matcher::Full(METRIC_DB_POOL_WAIT_DURATION_SECONDS.to_string()),
            DB_POOL_WAIT_DURATION_BUCKETS,
        )
        .context("error configuring database pool wait histogram buckets")?
        .set_buckets_for_metric(
            Matcher::Full(METRIC_HTTP_REQUEST_DURATION_SECONDS.to_string()),
            HTTP_REQUEST_DURATION_BUCKETS,
        )
        .context("error configuring HTTP request duration histogram buckets")
}

/// Maps an HTTP method to a bounded Prometheus label value.
fn canonical_http_method(method: &Method) -> &'static str {
    match *method {
        Method::DELETE => "DELETE",
        Method::GET => "GET",
        Method::HEAD => "HEAD",
        Method::OPTIONS => "OPTIONS",
        Method::PATCH => "PATCH",
        Method::POST => "POST",
        Method::PUT => "PUT",
        _ => "OTHER",
    }
}

/// Converts a `usize` counter or gauge value to `f64` for Prometheus export.
#[allow(clippy::cast_precision_loss)]
fn count_as_f64(value: usize) -> f64 {
    value as f64
}

/// Registers human-readable descriptions and units for all exported metrics.
fn describe_metrics() {
    describe_counter!(
        METRIC_ACTIVITY_TRACKER_DROPS_TOTAL,
        Unit::Count,
        "Total activity tracker events and UTM attributions dropped due to saturation or batch caps."
    );
    describe_gauge!(
        METRIC_DB_POOL_AVAILABLE,
        Unit::Count,
        "Currently available connections in the PostgreSQL connection pool."
    );
    describe_counter!(
        METRIC_DB_POOL_CHECKOUT_ERRORS_TOTAL,
        Unit::Count,
        "Total failed PostgreSQL connection pool checkout attempts."
    );
    describe_gauge!(
        METRIC_DB_POOL_MAX_SIZE,
        Unit::Count,
        "Configured maximum size of the PostgreSQL connection pool."
    );
    describe_gauge!(
        METRIC_DB_POOL_SIZE,
        Unit::Count,
        "Current number of open connections in the PostgreSQL connection pool."
    );
    describe_histogram!(
        METRIC_DB_POOL_WAIT_DURATION_SECONDS,
        Unit::Seconds,
        "Latency spent waiting to check out a connection from the PostgreSQL pool."
    );
    describe_gauge!(
        METRIC_DB_POOL_WAITING,
        Unit::Count,
        "Number of tasks currently waiting for a PostgreSQL pool connection."
    );
    describe_histogram!(
        METRIC_HTTP_REQUEST_DURATION_SECONDS,
        Unit::Seconds,
        "HTTP request latency by method and matched Axum route template."
    );
    describe_counter!(
        METRIC_HTTP_REQUESTS_TOTAL,
        Unit::Count,
        "Total HTTP requests served by method, matched Axum route template, and status code."
    );
    describe_counter!(
        METRIC_RATE_LIMIT_VERDICTS_TOTAL,
        Unit::Count,
        "Total rate limiter verdicts by limit name and verdict outcome."
    );
    describe_counter!(
        METRIC_WORKER_EARLY_RETURNS_TOTAL,
        Unit::Count,
        "Total background worker tasks that returned before graceful shutdown."
    );
    describe_gauge!(
        METRIC_WORKER_EXHAUSTED,
        Unit::Count,
        "Number of instances of each named background worker that exhausted their restart budget."
    );
    describe_counter!(
        METRIC_WORKER_PANICS_TOTAL,
        Unit::Count,
        "Total background worker task panics by worker name."
    );
    describe_gauge!(
        METRIC_WORKER_QUEUE_HEALTH_LAST_SUCCESS_TIMESTAMP_SECONDS,
        Unit::Seconds,
        "Unix timestamp of the most recent successful worker queue health snapshot."
    );
    describe_gauge!(
        METRIC_WORKER_QUEUE_JOBS,
        Unit::Count,
        "Current number of jobs or overdue items per worker queue and status."
    );
    describe_gauge!(
        METRIC_WORKER_QUEUE_OLDEST_PENDING_AGE_SECONDS,
        Unit::Seconds,
        "Age in seconds of the oldest pending job in each durable queue, or 0 when empty."
    );
    describe_gauge!(
        METRIC_WORKER_RUNNING,
        Unit::Count,
        "Number of currently running instances of each named background worker."
    );

    // Initialize unlabeled error counters and freshness gauges so zero-valued series exist at startup
    counter!(METRIC_DB_POOL_CHECKOUT_ERRORS_TOTAL).increment(0);
    gauge!(METRIC_WORKER_QUEUE_HEALTH_LAST_SUCCESS_TIMESTAMP_SECONDS).set(0.0);
}

/// Converts a non-negative `i64` database count to `f64` for Prometheus export.
#[allow(clippy::cast_precision_loss)]
fn i64_as_f64(value: i64) -> f64 {
    value.max(0) as f64
}

/// Installs the process-wide Prometheus recorder and marks metrics as enabled.
fn install_recorder() -> Result<PrometheusHandle> {
    // Build and install the process-wide Prometheus recorder
    let handle = build_prometheus_builder()?
        .install_recorder()
        .context("error installing Prometheus metrics recorder")?;

    // Register metric metadata and zero-valued startup series
    describe_metrics();

    // Mark metrics enabled so hot-path instrumentation begins recording
    METRICS_ENABLED.store(true, Ordering::Relaxed);
    Ok(handle)
}

/// Records gauges for one durable job queue.
fn record_durable_queue(queue: &'static str, health: &QueueHealth) {
    gauge!(METRIC_WORKER_QUEUE_JOBS, "queue" => queue, "status" => "failed")
        .set(i64_as_f64(health.failed));
    gauge!(METRIC_WORKER_QUEUE_JOBS, "queue" => queue, "status" => "pending")
        .set(i64_as_f64(health.pending));
    gauge!(METRIC_WORKER_QUEUE_JOBS, "queue" => queue, "status" => "processing")
        .set(i64_as_f64(health.processing));
    gauge!(METRIC_WORKER_QUEUE_JOBS, "queue" => queue, "status" => "unknown")
        .set(i64_as_f64(health.unknown));
    gauge!(METRIC_WORKER_QUEUE_OLDEST_PENDING_AGE_SECONDS, "queue" => queue)
        .set(i64_as_f64(health.oldest_pending_age_secs.unwrap_or(0)));
}

/// Renders Prometheus exposition output after refreshing live database pool gauges.
async fn render_metrics(State(state): State<MetricsState>) -> impl IntoResponse {
    // Refresh live database pool gauges before rendering the scrape payload
    record_db_pool_status((state.pool_status)());

    // Render Prometheus exposition text format
    let body = state.handle.render();

    (
        StatusCode::OK,
        [(CONTENT_TYPE, PROMETHEUS_CONTENT_TYPE)],
        body,
    )
}

/// Returns a low-allocation status code label string.
fn status_code_label(status: StatusCode) -> Cow<'static, str> {
    match status {
        StatusCode::OK => Cow::Borrowed("200"),
        StatusCode::CREATED => Cow::Borrowed("201"),
        StatusCode::NO_CONTENT => Cow::Borrowed("204"),
        StatusCode::MOVED_PERMANENTLY => Cow::Borrowed("301"),
        StatusCode::FOUND => Cow::Borrowed("302"),
        StatusCode::SEE_OTHER => Cow::Borrowed("303"),
        StatusCode::NOT_MODIFIED => Cow::Borrowed("304"),
        StatusCode::TEMPORARY_REDIRECT => Cow::Borrowed("307"),
        StatusCode::PERMANENT_REDIRECT => Cow::Borrowed("308"),
        StatusCode::BAD_REQUEST => Cow::Borrowed("400"),
        StatusCode::UNAUTHORIZED => Cow::Borrowed("401"),
        StatusCode::FORBIDDEN => Cow::Borrowed("403"),
        StatusCode::NOT_FOUND => Cow::Borrowed("404"),
        StatusCode::METHOD_NOT_ALLOWED => Cow::Borrowed("405"),
        StatusCode::CONFLICT => Cow::Borrowed("409"),
        StatusCode::PAYLOAD_TOO_LARGE => Cow::Borrowed("413"),
        StatusCode::UNPROCESSABLE_ENTITY => Cow::Borrowed("422"),
        StatusCode::TOO_MANY_REQUESTS => Cow::Borrowed("429"),
        StatusCode::INTERNAL_SERVER_ERROR => Cow::Borrowed("500"),
        StatusCode::BAD_GATEWAY => Cow::Borrowed("502"),
        StatusCode::SERVICE_UNAVAILABLE => Cow::Borrowed("503"),
        StatusCode::GATEWAY_TIMEOUT => Cow::Borrowed("504"),
        _ => Cow::Owned(status.as_str().to_string()),
    }
}
