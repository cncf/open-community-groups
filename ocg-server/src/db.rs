//! This module provides a trait-based abstraction layer over database operations.

use std::{borrow::Borrow, future::Future, hash::Hash, pin::Pin, sync::Arc, time::Instant};

use anyhow::{Context, Result};
use async_trait::async_trait;
use cached::{Cached, async_sync::RwLock};
use deadpool_postgres::{Client, Pool, Status as PoolStatus};
use serde::de::DeserializeOwned;
use tokio_postgres::{
    Statement,
    error::SqlState,
    types::{FromSql, Json, ToSql},
};

use crate::db::{
    activity_tracker::DBActivityTracker, auth::DBAuth, badges::DBBadges, common::DBCommon,
    community::DBCommunity, dashboard::DBDashboard, event::DBEvent, group::DBGroup,
    images::DBImages, inbox::DBInbox, meetings::DBMeetings, notifications::DBNotifications,
    payments::DBPayments, site::DBSite,
};

/// Module containing database functionality for the activity tracker.
pub(crate) mod activity_tracker;

/// Module containing authentication database operations.
pub(crate) mod auth;

/// Module containing durable badge award database operations.
pub(crate) mod badges;

/// Module containing common database operations.
pub(crate) mod common;

/// Module containing database functionality for the community site.
pub(crate) mod community;

/// Module containing database contract tests and their shared real-database
/// helpers, reused by manager contract tests in `services`.
#[cfg(test)]
pub(crate) mod contract_tests;

/// Module containing database functionality for dashboards.
pub(crate) mod dashboard;

/// Module containing database functionality for the event page.
pub(crate) mod event;

/// Module containing database functionality for the group site.
pub(crate) mod group;

/// Module containing database functionality for storing images.
pub(crate) mod images;

/// Module containing database functionality for the group inbox.
pub(crate) mod inbox;

/// Module containing database functionality for managing meetings.
pub(crate) mod meetings;

/// Module containing mock database implementation for testing.
#[cfg(test)]
pub(crate) mod mock;

/// Module containing database functionality for managing notifications.
pub(crate) mod notifications;

/// Module containing database functionality for payments and ticketing.
pub(crate) mod payments;

/// Module containing database functionality for global site.
pub(crate) mod site;

/// SQLSTATE raised by database functions for user-facing rejections.
///
/// Database functions raise `using errcode = 'OCG01'` when the message is safe
/// to show to the user. Any other database error, including the default
/// `P0001` of `raise exception`, is an internal failure.
pub(crate) const USER_FACING_DB_ERROR_CODE: &str = "OCG01";

/// Returns the message of a database error raised with the user-facing SQLSTATE.
///
/// Every other error, including database errors with another SQLSTATE, yields
/// `None` and stays internal.
pub(crate) fn user_facing_message(err: &anyhow::Error) -> Option<String> {
    let db_err = err.downcast_ref::<tokio_postgres::Error>()?.as_db_error()?;
    user_facing_db_message(db_err.code(), db_err.message())
}

/// Returns the message of a database error when its SQLSTATE is user-facing.
fn user_facing_db_message(code: &SqlState, message: &str) -> Option<String> {
    (code.code() == USER_FACING_DB_ERROR_CODE).then(|| message.to_string())
}

/// Database operations supported by root and transaction-scoped handles.
pub(crate) trait DBOperations:
    DBActivityTracker
    + DBAuth
    + DBBadges
    + DBCommon
    + DBCommunity
    + DBDashboard
    + DBEvent
    + DBGroup
    + DBImages
    + DBInbox
    + DBMeetings
    + DBNotifications
    + DBPayments
    + DBSite
    + Send
    + Sync
{
}

impl<T> DBOperations for T where
    T: DBActivityTracker
        + DBAuth
        + DBBadges
        + DBCommon
        + DBCommunity
        + DBDashboard
        + DBEvent
        + DBGroup
        + DBImages
        + DBInbox
        + DBMeetings
        + DBNotifications
        + DBPayments
        + DBSite
        + Send
        + Sync
{
}

/// Root database handle capable of opening an atomic unit of work.
#[async_trait]
pub(crate) trait DB: DBOperations {
    /// Starts a database unit of work.
    async fn begin(&self) -> Result<DynDBUnitOfWork>;
}

/// Transaction-scoped database unit of work.
#[async_trait]
pub(crate) trait DBUnitOfWork: DBOperations {
    /// Commits all database operations executed through this unit of work.
    async fn commit(self: Box<Self>) -> Result<()>;

    /// Rolls back all database operations executed through this unit of work.
    async fn rollback(self: Box<Self>) -> Result<()>;
}

/// Type alias for a thread-safe, shared database trait object.
pub(crate) type DynDB = Arc<dyn DB + Send + Sync>;

/// Type alias for an owned transaction-scoped database trait object.
pub(crate) type DynDBUnitOfWork = Box<dyn DBUnitOfWork + Send + Sync>;

/// DB implementation backed by `PostgreSQL`.
#[allow(clippy::type_complexity)]
pub(crate) struct PgDB {
    /// Connection pool for `PostgreSQL` clients.
    pool: Pool,
}

impl PgDB {
    /// Creates a new `PgDB` instance with the provided connection pool.
    pub(crate) fn new(pool: Pool) -> Self {
        Self { pool }
    }

    /// Returns a snapshot of the underlying connection pool state.
    pub(crate) fn pool_status(&self) -> PoolStatus {
        self.pool.status()
    }

    /// Checks out a pooled connection, recording wait latency when metrics are enabled.
    async fn checkout(&self) -> Result<Client> {
        // Avoid timing and metric calls when no metrics recorder is installed
        if !crate::metrics::is_enabled() {
            return Ok(self.pool.get().await?);
        }

        // Time the pool checkout and record wait latency and error outcome
        let started_at = Instant::now();
        let result = self.pool.get().await;
        crate::metrics::record_db_pool_checkout(started_at.elapsed(), result.is_ok());
        Ok(result?)
    }
}

#[async_trait]
impl DB for PgDB {
    /// [`DB::begin`].
    async fn begin(&self) -> Result<DynDBUnitOfWork> {
        // Hand the client to the unit of work before opening the transaction,
        // so a call cancelled mid-flight rolls back instead of returning the
        // client to the pool inside it
        let uow = PgUnitOfWork {
            client: Some(self.checkout().await?),
        };
        let client = uow.client.as_ref().context("unit of work has already completed")?;
        client.batch_execute("begin").await?;

        Ok(Box::new(uow))
    }
}

/// Transaction-scoped DB implementation backed by a pinned `PostgreSQL` client.
pub(crate) struct PgUnitOfWork {
    /// Pinned `PostgreSQL` client used for the unit of work.
    client: Option<Client>,
}

#[async_trait]
impl DBUnitOfWork for PgUnitOfWork {
    /// [`DBUnitOfWork::commit`].
    async fn commit(mut self: Box<Self>) -> Result<()> {
        let client = self.client.take().context("unit of work has already completed")?;

        match client.batch_execute("commit").await {
            Ok(()) => Ok(()),
            Err(err) => {
                let _ = client.batch_execute("rollback").await;
                Err(err.into())
            }
        }
    }

    /// [`DBUnitOfWork::rollback`].
    async fn rollback(mut self: Box<Self>) -> Result<()> {
        let client = self.client.take().context("unit of work has already completed")?;
        client.batch_execute("rollback").await?;
        Ok(())
    }
}

impl Drop for PgUnitOfWork {
    fn drop(&mut self) {
        let Some(client) = self.client.take() else {
            return;
        };

        if let Ok(handle) = tokio::runtime::Handle::try_current() {
            handle.spawn(async move {
                let _ = client.batch_execute("rollback").await;
            });
        }
    }
}

/// Database client source used by PostgreSQL-backed database implementations.
#[async_trait]
pub(crate) trait PgExecutor {
    /// Returns a client for a single database operation.
    async fn client(&self) -> Result<PgClient<'_>>;

    /// Executes a SQL statement, discarding the row count.
    async fn execute(&self, sql: &str, params: &[&(dyn ToSql + Sync)]) -> Result<()> {
        let db = self.client().await?;
        db.execute(sql, params).await?;
        Ok(())
    }

    /// Fetches a single row and deserializes a non-null JSON column.
    async fn fetch_json_one<T: DeserializeOwned + Send>(
        &self,
        sql: &str,
        params: &[&(dyn ToSql + Sync)],
    ) -> Result<T> {
        let db = self.client().await?;
        let row = db.query_one(sql, params).await?;
        let value = row.try_get::<_, Json<T>>(0)?.0;
        Ok(value)
    }

    /// Fetches a single row and deserializes a nullable JSON column.
    async fn fetch_json_opt<T: DeserializeOwned + Send>(
        &self,
        sql: &str,
        params: &[&(dyn ToSql + Sync)],
    ) -> Result<Option<T>> {
        let db = self.client().await?;
        let value = db
            .query_one(sql, params)
            .await?
            .try_get::<_, Option<Json<T>>>(0)?
            .map(|v| v.0);
        Ok(value)
    }

    /// Fetches exactly one row and extracts a scalar column value.
    async fn fetch_scalar_one<T: for<'a> FromSql<'a> + Send>(
        &self,
        sql: &str,
        params: &[&(dyn ToSql + Sync)],
    ) -> Result<T> {
        let db = self.client().await?;
        let value = db.query_one(sql, params).await?.get(0);
        Ok(value)
    }

    /// Fetches at most one row and extracts a scalar column value.
    async fn fetch_scalar_opt<T: for<'a> FromSql<'a> + Send>(
        &self,
        sql: &str,
        params: &[&(dyn ToSql + Sync)],
    ) -> Result<Option<T>> {
        let db = self.client().await?;
        let value = db.query_opt(sql, params).await?.and_then(|row| row.get(0));
        Ok(value)
    }

    /// Reports whether cached reads may use process-wide `#[cached]` stores.
    ///
    /// Returns `true` only on root pooled handles (`PgDB`). Transactions
    /// (`PgUnitOfWork`) and direct clients (`PgClient`) return `false` so
    /// transactional reads observe the transaction's own writes and never
    /// populate shared caches with uncommitted state.
    fn use_cache(&self) -> bool {
        false
    }
}

#[async_trait]
impl PgExecutor for PgDB {
    /// [`PgExecutor::client`].
    async fn client(&self) -> Result<PgClient<'_>> {
        Ok(PgClient::Pooled(Box::new(self.checkout().await?)))
    }

    /// [`PgExecutor::use_cache`].
    fn use_cache(&self) -> bool {
        true
    }
}

#[async_trait]
impl PgExecutor for PgUnitOfWork {
    /// [`PgExecutor::client`].
    async fn client(&self) -> Result<PgClient<'_>> {
        let client = self.client.as_ref().context("unit of work has already completed")?;

        Ok(PgClient::Pinned(client))
    }
}

#[async_trait]
impl PgExecutor for PgClient<'_> {
    /// [`PgExecutor::client`].
    async fn client(&self) -> Result<PgClient<'_>> {
        let client = match self {
            Self::Borrowed(client) => PgClient::Borrowed(client),
            Self::Pinned(client) => PgClient::Pinned(client),
            Self::Pooled(client) => PgClient::Borrowed(client),
        };

        Ok(client)
    }
}

/// `PostgreSQL` client used for one database operation.
///
/// Every statement is prepared through the connection's statement cache, so
/// repeated calls on a connection skip parsing and planning the statement.
pub(crate) enum PgClient<'a> {
    /// Client borrowed from an operation that checked it out from the pool,
    /// outside any unit of work.
    Borrowed(&'a Client),
    /// Client pinned to an open unit of work.
    Pinned(&'a Client),
    /// Client checked out from the pool for this operation.
    Pooled(Box<Client>),
}

impl PgClient<'_> {
    /// Executes a SQL statement.
    pub(crate) async fn execute(&self, sql: &str, params: &[&(dyn ToSql + Sync)]) -> Result<u64> {
        self.run_cached(sql, |client, statement| async move {
            client.execute(&statement, params).await
        })
        .await
    }

    /// Executes a SQL query.
    pub(crate) async fn query(
        &self,
        sql: &str,
        params: &[&(dyn ToSql + Sync)],
    ) -> Result<Vec<tokio_postgres::Row>> {
        self.run_cached(sql, |client, statement| async move {
            client.query(&statement, params).await
        })
        .await
    }

    /// Fetches exactly one SQL row.
    pub(crate) async fn query_one(
        &self,
        sql: &str,
        params: &[&(dyn ToSql + Sync)],
    ) -> Result<tokio_postgres::Row> {
        self.run_cached(sql, |client, statement| async move {
            client.query_one(&statement, params).await
        })
        .await
    }

    /// Fetches at most one SQL row.
    pub(crate) async fn query_opt(
        &self,
        sql: &str,
        params: &[&(dyn ToSql + Sync)],
    ) -> Result<Option<tokio_postgres::Row>> {
        self.run_cached(sql, |client, statement| async move {
            client.query_opt(&statement, params).await
        })
        .await
    }

    /// Returns the pooled connection behind this client.
    fn connection(&self) -> &Client {
        match self {
            Self::Borrowed(client) | Self::Pinned(client) => client,
            Self::Pooled(client) => client,
        }
    }

    /// Runs a SQL statement prepared through the connection's statement cache.
    ///
    /// A cached statement goes stale when a migration changes the result type
    /// of what it reads, and the server then rejects it with SQLSTATE `0A000`
    /// ("cached plan must not change result type"). The statement is evicted so
    /// later calls on the connection prepare it again. Outside a unit of work
    /// the rejected statement ran in its own implicit transaction, which the
    /// server rolled back, so the call is retried once with a fresh statement.
    /// Inside a unit of work the rejection aborted the transaction, so the
    /// error is propagated.
    async fn run_cached<'c, T, F, Fut>(&'c self, sql: &str, run: F) -> Result<T>
    where
        F: Fn(&'c Client, Statement) -> Fut,
        Fut: Future<Output = Result<T, tokio_postgres::Error>>,
    {
        let client = self.connection();

        // Run the statement prepared through the connection's cache
        let statement = client.prepare_cached(sql).await?;
        let err = match run(client, statement).await {
            Ok(value) => return Ok(value),
            Err(err) => err,
        };

        // Propagate any error other than a stale cached statement
        if err.code() != Some(&SqlState::FEATURE_NOT_SUPPORTED) {
            return Err(err.into());
        }

        // Evict the stale statement so later calls on this connection prepare it again
        client.statement_cache.remove(sql, &[]);

        // Propagate the error when the rejection aborted the unit of work
        if matches!(self, Self::Pinned(_)) {
            return Err(err.into());
        }

        // Retry once outside a unit of work with a freshly prepared statement
        let statement = client.prepare_cached(sql).await?;
        Ok(run(client, statement).await?)
    }
}

/// Ergonomic transaction helper layered over [`DB::begin`].
#[async_trait]
pub(crate) trait DBExt {
    /// Runs database work atomically and returns the callback output.
    async fn transaction<T, F>(&self, f: F) -> Result<T>
    where
        T: Send,
        F: for<'tx> FnOnce(&'tx dyn DBOperations) -> TransactionFuture<'tx, T> + Send;
}

#[async_trait]
impl<D> DBExt for D
where
    D: DB + Send + Sync + ?Sized,
{
    async fn transaction<T, F>(&self, f: F) -> Result<T>
    where
        T: Send,
        F: for<'tx> FnOnce(&'tx dyn DBOperations) -> TransactionFuture<'tx, T> + Send,
    {
        let uow = self.begin().await?;
        let result = f(uow.as_ref()).await;

        match result {
            Ok(value) => {
                uow.commit().await?;
                Ok(value)
            }
            Err(err) => {
                let _ = uow.rollback().await;
                Err(err)
            }
        }
    }
}

/// Boxed transaction callback future.
pub(crate) type TransactionFuture<'a, T> = Pin<Box<dyn Future<Output = Result<T>> + Send + 'a>>;

/// Returns a fresh value from a `#[cached]` store without taking its fill lock.
///
/// Cached reads probe the store before checking out a client and fill it
/// through the cached function only on a miss. The client is therefore always
/// acquired before the fill lock, and a hit never takes a pool connection.
pub(crate) async fn cache_probe<C, K, Q, V>(cache: &RwLock<C>, key: &Q) -> Option<V>
where
    C: Cached<K, V>,
    K: Borrow<Q>,
    Q: Eq + Hash + ?Sized,
    V: Clone,
{
    cache.write().await.cache_get(key).cloned()
}

#[cfg(test)]
mod tests {
    use std::{sync::Arc, time::Duration};

    use anyhow::{Result, anyhow};
    use cached::cached;
    use tokio::{sync::Notify, time::timeout};
    use tokio_postgres::error::SqlState;

    use crate::db::{
        DBExt, USER_FACING_DB_ERROR_CODE, cache_probe, mock::MockDB, user_facing_db_message,
        user_facing_message,
    };

    #[tokio::test]
    async fn test_cache_probe_returns_without_waiting_for_in_progress_fill() {
        // Setup a cached fill that holds its key lock until released
        #[cached(
            max_size = 16,
            ttl_secs = 60,
            key = "String",
            convert = r#"{ String::from(name) }"#,
            sync_writes = "by_key"
        )]
        async fn fill(name: &str, started: Arc<Notify>, release: Arc<Notify>) -> Result<String> {
            started.notify_one();
            release.notified().await;
            Ok(name.to_uppercase())
        }
        let started = Arc::new(Notify::new());
        let release = Arc::new(Notify::new());
        let fill_handle = tokio::spawn({
            let (started, release) = (started.clone(), release.clone());
            async move { fill("key", started, release).await }
        });
        started.notified().await;

        // Probe while the fill is in progress
        let value = timeout(Duration::from_secs(1), cache_probe(&FILL, "key"))
            .await
            .expect("probe not to wait for the in-progress fill");

        // Check the in-progress fill is reported as a miss
        assert_eq!(value, None::<String>);

        // Release the fill and check its value is served
        release.notify_one();
        fill_handle
            .await
            .expect("fill task to complete")
            .expect("fill to succeed");
        assert_eq!(cache_probe(&FILL, "key").await, Some("KEY".to_string()));
    }

    #[test]
    fn test_user_facing_db_message_keeps_only_user_facing_sqlstate() {
        let message = "event has reached capacity";
        let cases = [
            (
                "OCG01 user-facing rejection",
                SqlState::from_code(USER_FACING_DB_ERROR_CODE),
                Some(message.to_string()),
            ),
            ("P0001 raise exception", SqlState::RAISE_EXCEPTION, None),
            ("23505 unique violation", SqlState::UNIQUE_VIOLATION, None),
        ];

        for (case, code, expected) in cases {
            assert_eq!(user_facing_db_message(&code, message), expected, "{case}");
        }
    }

    #[test]
    fn test_user_facing_message_ignores_non_database_errors() {
        assert_eq!(
            user_facing_message(&anyhow!("event has reached capacity")),
            None
        );
    }

    #[tokio::test]
    async fn test_transaction_commits_successful_work() {
        // Setup transaction-scoped database mock
        let mut uow = MockDB::new();
        uow.expect_list_timezones()
            .times(1)
            .returning(|| Ok(vec!["UTC".to_string()]));
        uow.expect_commit().times(1).returning(|| Ok(()));
        uow.expect_rollback().never();

        // Setup root database mock
        let mut db = MockDB::new();
        db.expect_begin().times(1).return_once(|| Ok(Box::new(uow)));

        // Run the transaction helper
        let timezones = db
            .transaction(|tx| Box::pin(async move { tx.list_timezones().await }))
            .await
            .expect("transaction to succeed");

        // Check callback output is returned
        assert_eq!(timezones, vec!["UTC"]);
    }

    #[tokio::test]
    async fn test_transaction_rolls_back_failed_work() {
        // Setup transaction-scoped database mock
        let mut uow = MockDB::new();
        uow.expect_list_timezones()
            .times(1)
            .returning(|| Err(anyhow!("database failure")));
        uow.expect_commit().never();
        uow.expect_rollback().times(1).returning(|| Ok(()));

        // Setup root database mock
        let mut db = MockDB::new();
        db.expect_begin().times(1).return_once(|| Ok(Box::new(uow)));

        // Run the transaction helper
        let err = db
            .transaction(|tx| Box::pin(async move { tx.list_timezones().await }))
            .await
            .expect_err("transaction to fail");

        // Check original callback error is preserved
        assert_eq!(err.to_string(), "database failure");
    }
}
