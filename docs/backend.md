# Backend layer

This document describes the architecture of the `ocg-server` backend: which
module may depend on which, where a kind of type lives, how side effects are
made durable, how errors reach users, which layer proves which behavior, and
how work that leaves the process is bounded. It complements
[database.md](database.md), which owns the PostgreSQL side of the `db`
boundary.

It states rules and contracts only. Inventories of functions, types, and
configuration keys, worked examples, tuning constants, measurements, and
rejected alternatives live in code doc comments, tests, and pull request
descriptions. The document changes only when a rule or contract described
here is introduced, removed, or altered; most changes do not touch it.

## Layer map

```text
ocg-server/src/
  router/           Route tables, permission middleware layering, shared State
  handlers/         HTTP handlers: extraction, delegation, response shaping
  activity_tracker  Batched page-view activity tracking
  auth              Session store, password/OAuth2/OIDC authentication backend
  services/         Workflows, managers, providers, workers, notifications
  db/               Database traits, PostgreSQL wrappers, operation types, mock
  metrics           Prometheus metrics instrumentation and internal `/metrics`
  types/            Domain shapes, read models, request forms
  templates/        Askama Template structs, view-only enums, filters, emails
```

Dependencies point in one direction: `router -> handlers -> services -> db`,
with one explicit exception for `auth`'s session and user types
(`auth <-> db`, `auth <-> types`, and `templates -> auth`). `metrics`,
`types/`, and `templates/` are otherwise leaves (`metrics` depends only on
`types/` and may be called by `router`, `handlers`, `activity_tracker`,
`auth`, `services`, and `db`). `auth` and `activity_tracker` sit beside
`services` and may depend on `services`, `db`, `metrics`, and `types`.

Allowed edges:

- `metrics -> types`, `templates -> types`, `db -> types`, `services -> types`.
- `db -> metrics`, `services -> metrics`, `activity_tracker -> metrics`,
  `auth -> metrics`, `handlers -> metrics`, `router -> metrics`.
- `db -> auth`, `templates -> auth`, `types -> auth` for the session and user
  types owned by `auth` (forming the allowed `auth <-> db` and `auth <-> types`
  cycles).
- `services -> templates::notifications` for the email templates only, whose
  serialized form is the `template_data` contract described in
  [Serde derives](#serde-derives).
- `handlers -> db` for reads through `DynDB`: page, details, list, and lookup
  handlers keep their direct reads.

Forbidden edges:

- `types -> {templates, metrics, services, db, handlers, activity_tracker}`.
- `templates -> {metrics, services, db, handlers, activity_tracker}`.
- `metrics -> {templates, services, db, handlers, auth, activity_tracker}`.
- `db -> {templates, services, handlers, activity_tracker}`.
- `services -> {handlers, auth, activity_tracker}`.
- `auth -> {handlers, templates, activity_tracker}`.
- `activity_tracker -> {handlers, templates, auth}`.
- `handlers -> db::<module>::{*Input, *Result}` operation types. A handler
  that needs to build one is orchestrating a workflow and delegates it to
  `services/`.
- `handlers -> services::*` provider traits, adapters, and constructors.
  Handlers call managers instead.

`layers::layer_dependencies_follow_backend_rules` (`ocg-server/src/layers.rs`,
run by `just server-tests`) enforces these rules over every Rust file under
each layer's root module and directory (`handlers`, `activity_tracker`, `auth`,
`services`, `db`, `metrics`, `templates`, `types`), tests included. Its
allowance lists are empty and an allowance that matches nothing fails the
test, so new code never adds one.

A type that two layers need lives in `types/`. A `db` operation type that
carries notification content stores it as an already serialized
`serde_json::Value`, so `db` never depends on the email template types.

## Type ownership and placement

A type lives where the contract it represents is consumed. A serde derive is
a symptom of a boundary, not the rule for where a type goes.

- `types/`: domain shapes, read models returned by SQL functions, and every
  request form or DTO that a service or manager consumes. A form type that a
  handler validates and then hands to a manager is a service contract and
  belongs here.
- `templates/`: `#[derive(Template)]` structs, view-only enums, filters,
  helpers, and email templates. Rendering helpers stay next to the template
  that uses them unless a handler or service also calls them. View models
  prepared for rendering and payloads that only the handler deserializes and
  the template consumes stay with the template.
- `db/<module>.rs`: input and result types for that module's own SQL
  operations, consumed only by `db` and `services`.
- `handlers/`: only response-only shapes that no other layer reads and
  request-shaping inputs that the handler consumes itself.
- Manager input and outcome types live in the manager module that consumes
  them, next to the trait. The validated forms they wrap live in `types/`.

Placement inside `types/`:

- A type shared by two or more dashboard sections, or by the public site,
  lives in a domain module (`types/event.rs`, `types/group.rs`).
- A type used by exactly one dashboard section lives in
  `types/dashboard/<scope>/<section>.rs`, mirroring
  `handlers/dashboard/<scope>/<section>.rs`.
- A type is promoted to a domain module when its second consumer appears,
  not before.
- Dashboard list defaults live in `types/dashboard.rs` next to the
  `*Filters` that use them.
- Two projections of one concept for different audiences stay separate types
  until a consumer handles both uniformly; a generic shape without a reader
  couples them for nothing.

## Naming

- The same name in different modules is allowed only for different
  projections of one concept for different audiences (for example the group
  and user views of a CFS submission). Identical structs are never
  duplicated; the second occurrence imports the first.
- Different kinds of shape use suffixes: `*Input` and `*Update` for
  validated forms, `*Filters` for list filters, `*Output` for paginated or
  capped search results, `*Minimal`, `*Summary` and `*Full` for read-model
  projections, `*Stats` for aggregates.
- A read model and the form that mutates it never share a name in the same
  crate (`Event` is the read model, `EventInput` the form).

## Serde derives

`Serialize` and `Deserialize` appear only where a type crosses a boundary:

- SQL JSON returned by or passed to a database function.
- Query strings (`serde_qs`) and form bodies.
- Notification `template_data`.
- Template data embedded in a page through the `json` filter.

Template structs that are only rendered do not derive them.

Persisted notification payloads are a compatibility contract.
`templates::notifications::*` structs are stored as `template_data` and read
back by the delivery worker after deployment. Each implements
`templates::notifications::NotificationTemplate`, which owns the email
subject and the completion of stored root-relative URLs with the deployment
base URL; the worker only maps a `NotificationKind` to its struct and renders
it through that trait. Moving or renaming one of these types must not change
its serialized form. Removing a field, changing a field's meaning, or
evolving an enum requires an explicit decision recorded in the PR and, when
incompatible, a conversion step in the worker. Fixtures for supported older
shapes live in `services/notifications/tests.rs` as literal JSON, never
built from the current constructors, so a breaking change fails a test
instead of silently updating both sides.

## Managers

A manager is a trait with a `mockall` mock (`#[cfg_attr(test, automock)]`)
and a `Dyn*` alias held in `router::State`. It exists for a cohesive workflow
family that benefits from a mockable boundary between handlers and the
database. Opening a transaction, calling an external provider, or performing
two or more database writes are signals that a workflow belongs behind a
manager, not the rule; workflow cohesion and the value of the test boundary
decide the scope. The current managers are the `*Manager` traits under
`services/`, with providers (`PaymentsProvider`, `MeetingsProvider`,
`EmailSender`, `ImageStorage`) as the traits they call out through.

Everything that does not warrant a manager is a free function over
`&dyn DBOperations` in `services/`, or stays in the handler when it is
request shaping only.

Manager methods return a typed error with exactly two variants,
`Rejected(String)` and `Other(anyhow::Error)`. `Rejected` is a business
decision made in Rust; `Other` wraps database and provider failures unchanged
so `HandlerError::from(anyhow::Error)` can still classify `OCG01` rejections.
Provider errors with their own user-facing variants convert into the manager
error with `From`, mapping correctable variants to `Rejected`. Conflict
outcomes are returned as the kebab-case `Display` of the `db` conflict enums,
so handlers never import a `db` type.

Pure eligibility predicates take the clock as a parameter: the manager reads
`Utc::now()` once per operation and passes it down; `Utc::now()` convenience
wrappers exist only for templates and delegate to the `*_at(now)` variants.

Manager wiring follows `setup_payments_manager` in `main.rs`; handler tests
inject mocks through `TestRouterBuilder::with_*_manager`, whose defaults
expect no calls.

## Side-effect durability

Every side effect chooses its durability at the call site.

- **Required** work is part of the operation: it runs inside the caller's
  `DBExt::transaction(|tx| ...)` closure and its failure propagates, rolling
  the operation back. Required notifications call the named
  `services::notifications::enqueue::*` functions with the transaction
  handle. The transactional guarantee comes from the closure and is proven by
  rollback tests, not by a parameter type: `DBUnitOfWork` implements
  `DBOperations`, so `tx: &dyn DBOperations` cannot enforce it.
- **Best-effort** work runs after commit, is logged with `warn!` on failure
  together with the identifiers needed to reconstruct it, and never undoes or
  fails the core operation. Best-effort notifications go through the named
  helpers in `services::notifications::best_effort`, each of which loads its
  context, builds its payload, enqueues, and logs, so the caller passes
  identifiers only.

A transaction exists only to commit two or more database calls together,
such as a write and its required notification. A single database call with no
required work is already atomic, because the database function runs as one
statement, so it is called directly on `DynDB` without `DBExt::transaction`.

Enqueue helpers own the notification content; callers pass identifiers and
configuration. Content assertions live with the helper, not with the caller.
Pure payload builders live in `services::notifications::payloads`. No handler
constructs a `db`-owned notification type.

Durability has a limit that no code can remove: when the commit
acknowledgement is lost (a connection dropped after `commit` was sent), the
outcome is uncertain to the caller. Only the persisted state is authoritative;
callers surface the error and never assume the write failed.

## Error contract

`handlers/error.rs` owns `HandlerError`. `database.md` describes the SQL side:
user-facing rejections raise `OCG01`, everything else stays internal.

| Variant | Status | Body |
| --- | --- | --- |
| `Auth` | 401 | empty |
| `Database(msg)` | 422 | `msg`, the `OCG01` message raised by SQL |
| `Deserialization(detail)` | 422 | `invalid request payload`; detail logged |
| `Forbidden` | 403 | empty |
| `Multipart(err)` | `err.status()` | fixed text, empty on 500; detail logged |
| `NotFound` | 404 | empty |
| `Payload(status, msg)` | `status` | fixed text, empty on 500; detail logged |
| `Rejected(msg)` | 422 | `msg`, a business rejection decided in Rust |
| `Validation(report)` | 422 | the `garde` report |
| `Other`, `Serde`, `Session`, `Template` | 500 | empty |

Rules:

- `From<anyhow::Error>` is the classification point. It inspects the
  SQLSTATE and maps `OCG01` to `Database(msg)`; any other database error and
  every non-database error become `Other`. Handlers propagate `anyhow`
  results with `?` and never match on message text.
- `Database` is constructed only by `From<anyhow::Error>`. A rejection decided
  in Rust (a missing prerequisite, an invalid state transition, a form rule
  that `garde` cannot express) is `Rejected(msg)` with a concise, lowercase,
  user-facing message. Wrapping such a rejection in `anyhow!` turns it into a
  500.
- A typed service error with an `Other(anyhow::Error)` variant converts to
  `HandlerError` through `HandlerError::from(err)`, never by wrapping in
  `HandlerError::Other(err)` directly, which would turn an `OCG01` rejection
  raised inside the service into a 500. Its user-facing variants map to
  `Rejected`.
- `Deserialization` carries parser output that is never returned to the
  client; `into_response` answers with the fixed body. Parse failures in the
  validated extractors and query-string conversions use this variant; `garde`
  failures keep returning the field-level report through `Validation`.
- `Multipart` carries axum's multipart read error and answers with its
  status: 413 `request payload too large` over the body limit, 400
  `invalid request payload` for a malformed body, and an empty 500 when the
  body stream fails. Handlers propagate it with `?`.
- `Auth` carries no payload. Callers that need the underlying cause in logs
  record it before mapping.
- `into_response` is the single logging point for a `HandlerError`. The 4xx
  variants are logged with `warn!`, because the client can correct them; the
  500 variants are logged with `error!` and the full `anyhow` cause chain.
  Handlers do not log the errors they return, so a failure is never written
  twice.
- Internal detail (database errors, provider errors, panics) is logged
  through the request span and never written to the response body.

## Handler shape

A handler does extraction, delegation, and response shaping, in this order:

1. **Extraction**: path, query, and form data through the typed extractors
   in `handlers/extractors.rs`. Extractors deserialize and run `garde`
   validation; a handler does not re-validate. A handler that reads the
   query string for its own use takes `ValidatedQuery<T>`; `RawQuery` remains
   only where the raw string is forwarded to a shared `prepare_*` helper
   because the filter type is known at runtime, and that helper parses it
   with `ValidatedQuery::<T>::parse` so the contract has one implementation.
2. **Authorization**: route-level permission middleware in
   `router/dashboard.rs` is the authorization boundary (see the
   authorization rule in `database.md`). The selected-context middleware in
   `handlers/auth/middleware.rs` resolves the community and group selected in
   the session, repairs a selection the user can no longer read, and rejects
   requests rendered for another context. A handler only adds checks the
   route cannot express, such as ownership of a specific row.
3. **Reads**: page, details, list, and lookup handlers read through `DynDB`
   directly.
4. **Action**: one call to a manager, a `services/` function, or a single
   atomic `DynDB` method whose database function validates, mutates, and
   audits on its own. A handler never calls a provider or builds `db/`
   operation types. A handler never
   opens a transaction; every multi-step workflow is behind a manager.
5. **Side effects**: best-effort work after the action, following
   [Side-effect durability](#side-effect-durability).
6. **Response**: status, headers (`HX-Trigger`, `HX-Redirect`,
   `hx-push-url`), and body. Response-only shapes and contracts stay in the
   handler.

Every `Result`-returning handler and `HandlerError`-rejecting extractor carries
`#[instrument(skip_all)]`, without `err`: the returned `HandlerError` is logged
once by `into_response` at the severity of its variant. Extractors whose
rejection type is a tuple keep `#[instrument(skip_all, err(Debug))]`, adding
`level = "warn"` when their rejections are client errors.

`db/` methods carry `#[instrument(skip(self, ...), err)]`. Because `err`
writes every span field on failure, including the `OCG01` rejections that end
as a 422, span fields are limited to stable identifiers (UUIDs, provider
object ids, enums, amounts). Payloads (JSON, attachments, template data),
free text (notes, details, reasons), binary data, bulk vectors, and `input`
structs are skipped; a `fields(entries = data.len())` keeps a size signal
when the skipped argument is a batch.

Pure domain logic (recurrence expansion, eligibility predicates) lives in
`services/` or `types/`, not under `handlers/`.

## Viewer preferences

Presentation-only viewer preferences (the color theme and the desktop
version) live in browser storage. The inline pre-paint script and static
JavaScript apply them. They never reach a handler, a template, a cookie or a
request header the server reads, so a page renders the same bytes for every
viewer and its cache headers never vary by preference.

## Test layering

Each behavior is proven at the cheapest layer able to prove it. The mock
surface per layer:

- Handler (`handlers/**/tests.rs`): mocks managers and `MockDB` for reads
  and session; asserts status, headers, body, and the identifiers passed to
  the manager or notifier.
- Template render (`templates/**/tests.rs`): no mocks; builds the template
  struct from `types::tests` builders, renders it, and asserts the markup
  each template branch produces (copy, attributes, links, `data-*` and ARIA
  hooks, escaping). A template contract that needs no request is proven
  here, not in a handler test.
- Manager and service (`services/**/tests.rs`): mocks `MockDB`, providers,
  and `MockNotificationsManager`; asserts workflow order, commit or
  rollback, and side effects enqueued or suppressed. Manager tests do not
  import `handlers`.
- Notification helper (`enqueue`, `best_effort`, and `payloads` tests):
  mocks `MockDB` and `MockNotificationsManager`; asserts notification kind,
  recipients, `template_data` content, and the tracking record. Callers,
  including handler tests, assert only kind, recipients, and identifiers.
- Error contract (`handlers/error/tests.rs`): no mocks; asserts each
  `HandlerError` variant's status and body, and the status and body each
  typed manager error kind (`OCG01` rejection, `Rejected`, internal failure)
  maps to through its `From` impl.
- Contract (`db/contract_tests`, `just db-contract-tests`): real database;
  asserts SQL JSON to Rust DTO shapes, lock ordering, the `PgUnitOfWork`
  lifecycle (rollback on drop, explicit rollback, failing deferred
  constraint on commit), that an `OCG01` rejection reaches Rust as a
  user-facing error, and manager compositions that mocks cannot prove. Every
  database trait method backed by `fetch_json_*` has at least one ignored
  `db_contracts_*` test under `db/contract_tests/`, enforced by
  `layers::fetch_json_db_methods_have_contract_tests`. A test that only
  re-asserts a pgTAP `throws_ok` rejection is not repeated here; a rejection
  is asserted only as the outcome of a race, lifecycle, or composition the
  test exists to prove, or to pin how a wrapper passes its arguments.

Rules that follow from the layering:

- Handler tests build the router with `TestRouterBuilder` and the shared
  session and permission helpers. A handler behind a manager has one or two
  manager expectations per test and no workflow `MockDB` expectations. The
  mapping of typed manager errors to responses is proven once by the error
  contract tests; each route that calls a manager has one test showing that
  a manager rejection returns 422 with its message.
- Handler DB-failure tests exist only when they prove something the error
  contract tests cannot: a failure mapped to a non-500 status, a suppressed
  later side effect (asserted with `.never()` on the side effect and its
  context reads), or an error path outside `HandlerError` (middleware,
  extractors). A handler that only propagates a direct `DynDB` call with `?`
  has no per-route DB-error test.
- Shared sample builders for domain types live in `types/tests.rs`;
  `handlers/tests.rs` re-exports them, and `services` or `templates` tests
  import them from `types::tests`, so test code follows the same dependency
  direction as production code. Other shared helpers live next to what they
  build: `MockDB` expectation helpers in `db::mock`, configuration samples in
  `config::tests`, router, request, session, and permission helpers in
  `handlers/tests.rs`, and helpers that belong to no layer (byte fixtures,
  text normalization, polling) in `test_util`.
- A test file's local helpers share what is identical and incidental across
  its tests and keep visible what each test exists to prove. Request
  builders for a route and the fixed set of context reads a page always
  performs belong in a helper; a read whose return value drives the scenario
  is passed to the helper as an explicit argument, never selected by a flag,
  and is written inline when only one test needs it. Assertions on the
  response (status, headers, body) stay inline in every test.
- Pure functions and value logic are tested with tables: one test iterates
  labeled cases and every assertion message names the case. Handler and
  manager tests keep one test per scenario.
- JS unit tests (`tests/unit`) prove static JavaScript behavior and never
  read Askama template source, except plain script files under `templates/`
  that a template includes verbatim (no Askama syntax), which JS tests may
  load to exercise their behavior. Only the unit test runner
  (`tests/unit/web-test-runner.config.mjs`) reads `common/base.html`, to
  derive the vendored bundle paths the tests load. Template contracts are
  proven by template render tests, or by handler or e2e tests when a
  request is needed.
- Rust and e2e tests do not assert utility classes, except a class that is
  the state contract of a script or third-party library, asserted with a
  comment saying so. When a style is what an e2e test exists to check, the
  test asserts its computed value.
- A test is removed only when the PR description names the test that proves
  the same behavior, at the same or another layer. A test with no
  replacement stays, unless it asserts only styling (utility classes, markup
  order or shape) or what the compiler already checks (Askama macro
  signatures, template fields); the PR description lists those tests and
  cites this rule.

## Bounded operations and worker health

Rule: every call that leaves the process has a connection deadline and a
total-operation deadline set at the boundary that owns the client, and a
timed-out write is classified by whether the external outcome is known: a
call with a deterministic idempotency key is retryable; one without follows
an unknown-outcome path (recorded as unknown, or made safe to retry by the
provider adapter itself), never a blind retry.

### Outbound deadlines

Deadlines come from typed configuration under the section that owns the
client. Every HTTP client is built once through `util::build_http_client`
from an `HttpClientConfig`, whose request deadline covers the whole exchange
including the response body. SMTP has separate connect and send deadlines
applied by the email sender. S3 image storage applies separate connect and
request deadlines in `S3ImageStorage`, with the request deadline covering both
the SDK operation and response body streaming. PostgreSQL connections get the
pool `create`, `wait`, and `recycle` timeouts, TCP keepalive and user-timeout
socket bounds that close a connection whose network path died, plus
server-enforced `statement_timeout` and `idle_in_transaction_session_timeout`
session defaults, all applied in `ocg_common::db::create_pool`; a path that
legitimately needs longer raises the limit with `set local statement_timeout`
inside its own transaction.

Classification at the boundary:

- Payment provider writes carry a deterministic idempotency key and are
  retryable; durable payment jobs release their claim on failure and are
  claimed again.
- An SMTP delivery that times out after the session is established is an
  unknown outcome and is recorded as such, never retried blindly; a
  connection timeout before that point is retryable.
- A meeting provider creation without an idempotency key is made safe to
  retry by recording a durable create-attempt marker at claim time and
  stamping every created meeting with a provider reference; the first create
  skips the adoption scan, while retries and recoveries scan the host pool
  (checking the last reserved host first) and adopt an existing match before
  creating.
- S3 image uploads key objects by content hash, so a timed-out write is
  idempotent and safe for the caller to retry.
- A PostgreSQL statement timeout is not an unknown outcome: the server
  aborts the statement, so the write did not happen. The only ambiguous case
  is a commit whose acknowledgement is lost, which the durable job claims and
  stale-claim recovery cover.

### Workers and shutdown

Workers are built on `services/workers.rs`: `run_worker` drives
cancellation-aware iterations, `claim_loop` claims and releases jobs, and
`BackgroundTasks` spawns and observes workers.

- `BackgroundTasks::spawn` takes a worker name and a worker factory so the
  supervisor can rebuild the worker after a panic; several instances may share
  a name. Any state that must survive a panic (such as shared channel
  receivers) must live outside the spawned future. A tracked monitor records
  how each worker ended in the shared `WorkerRegistry`: a return after
  cancellation or an abort during shutdown is an expected stop, while a return
  before cancellation or a panic is an unexpected exit logged with the worker
  name and recorded in `/metrics`.
- Panicked workers (including synchronous panics in the worker factory) are
  restarted automatically with bounded exponential backoff up to a per-worker
  consecutive restart budget (reset after a sustained healthy run), healing
  transient panics without restarting the process. Backoff sleeps are
  cancellation-aware so shutdown never waits on them. A worker that panics
  during shutdown, returns early before cancellation, or exhausts its restart
  budget is not restarted; an exhausted worker stays stopped until the process
  restarts, logs an error, and raises `ocg_worker_exhausted` so alerts fire
  without impacting HTTP serving capacity.
- Worker and database state are deliberately kept out of the HTTP probes,
  and both probes sit outside session loading so a request carrying a session
  cookie never touches PostgreSQL. `/health-check` is strictly the readiness
  and shutdown-drain probe: it returns 200 while serving and 503 during drain
  without checking PostgreSQL or background workers, because tying readiness
  to non-critical workers would remove serving capacity without healing
  anything. `/livez` is strictly the process and runtime liveness probe: it
  always returns 200 while the HTTP runtime is responsive, including during
  shutdown drain and regardless of PostgreSQL or background worker health, so
  transient database outages or dead non-critical workers never trigger
  cluster-wide restart loops (`CrashLoopBackOff`). Worker and queue state are
  surfaced through tracing and `/metrics` instead.
- A terminate signal starts a drain: `/health-check` returns 503 while the
  server keeps serving requests for a fixed delay, so load balancers stop
  routing new requests before the HTTP server stops. An interactive interrupt
  stops immediately. Worker shutdown starts after the HTTP server stops.
- `BackgroundTasks::shutdown` cancels every worker and waits up to
  `server.shutdown_grace_period_secs` for them to finish their in-flight
  unit; workers still running when the grace period expires are aborted,
  always targeting whichever instance is currently live (including restarted
  instances). A job left in `processing` by an aborted worker is recovered by
  the stale-claim recovery workers on the next start. Idle workers stop as soon
  as they observe cancellation, and pauses between retries are
  cancellation-aware, releasing the claim instead of recording an outcome.

### Signals and identifiers

Operational signals use two telemetry paths: structured tracing logs and an
optional dedicated internal Prometheus `/metrics` listener (bound separately
from the public router and never publicly routed). All metric labels stay
strictly bounded in cardinality: HTTP metrics key paths by Axum `MatchedPath`
with unmatched requests bucketed as `"fallback"`, and unknown HTTP methods
collapse to a single catch-all label. Live connection pool gauges refresh on
scrape, while request, checkout-wait, worker-lifecycle, rate-limit, and
activity-tracker signals record at their owning boundaries.

The `queue-health` worker (`services/workers/queue_health.rs`) periodically
logs and exports Prometheus gauges for durable job queue backlogs and dead
letters, meeting synchronization and auto-end backlogs, overdue enrollment
holds, and snapshot freshness, and periodically logs per-worker running,
exhausted, and unexpected-exit counts from `WorkerRegistry` (whose Prometheus
worker metrics update directly on lifecycle transitions). Other workers that
scan domain rows without a dedicated backlog query have no backlog signal.

Stable identifiers make a failure reconstructible across spans: every request
gets an `x-request-id` (generated when the client sends none, echoed in the
response) that is a field of the request span, and durable jobs log their
row identifier on every outcome, from enqueue to delivery.

### CPU-heavy work

CPU-bound work runs off the async executor through
`services::blocking::BlockingExecutor`, which wraps `spawn_blocking` in a
semaphore sized by `server.max_blocking_concurrency`, so a burst cannot
saturate the blocking pool. One executor is created in `main` and shared by
everything that runs CPU-bound work (password hashing and verification, image
validation and hashing, and badge signing, verification, encoding, and PNG
processing).

### Bounded exports

An export that loads its rows and builds the file in memory states its
supported size explicitly and rejects larger requests rather than streaming.
The handler rejects them with `HandlerError::Rejected`, unless the size can
only be measured in the database without loading the rows (for example the
bytes of stored JSON); then the export function checks the bound before
building its payload and raises `OCG01`. The bound is chosen from a
measurement at that size, recorded on the constant that defines it; streaming
is adopted only when the measured cost is unacceptable.

### Lossy best-effort pipelines

A best-effort pipeline states whether it is lossy or durable and what saturation
does to its callers. The activity tracker (`src/activity_tracker.rs`) is
**deliberately lossy**: page-view analytics never fail a request or make it wait
on the tracker. Every stage hands work on with a non-blocking send on a bounded
queue, drops and counts what does not fit, and reports the drops through
tracing; a slow database delays writes instead of stalling the request path. The
only read on the request path is the cached lookup of the UTM values an event
accepts, made only for views carrying usable UTM parameters; a failed lookup
drops the attribution, never the view. On shutdown the aggregator drains what is
queued and hands the final batch to the flusher; if the flusher is congested,
the worker is aborted at the end of the grace period like any other stalled
worker.

## Cached reads and transactions

Rule: a `#[cached]` read caches data where staleness up to the TTL is
acceptable. The cache is a performance tool, not a consistency mechanism, and
the TTL is the only invalidation. Each cached trait method documents its TTL.
A cached read probes the cache before checking out a client, so a fast-path hit
never takes a pool connection or reaches the database. On a miss it checks out
the client first and only then enters the cached function (which rechecks the
cache under its per-key fill lock when `sync_writes` is enabled; positive-only
lookups omit `sync_writes` so uncached misses do not serialize while holding
pooled connections). No caller waits for a pool connection while holding the
fill lock, which transactions holding their connections would queue behind.

Process-wide caches are only used through root pooled handles (`PgDB`).
`PgExecutor::use_cache` returns `true` only for `PgDB` and `false` for
transaction-scoped handles (`PgUnitOfWork`) and direct clients (`PgClient`).
Every cached database read checks `self.use_cache()` before probing or entering
its `#[cached]` store and executes the underlying query directly on
`self.client().await?` when caching is disabled. This structural bypass ensures
that a transaction always sees its own uncommitted writes and can never
populate a shared cache with uncommitted or rolled-back state. Enforced by
`layers::cached_db_reads_respect_use_cache`.

Cache entries are keyed by the data they describe and are global to the
process. Every `PgDB` in a process shares them, which is the intended
production shape (one pool, one database). Every non-singleton `#[cached]`
attribute specifies a `max_size` bound so cache memory stays bounded, enforced
by `layers::keyed_cached_reads_specify_max_size`.
