# Frontend Unit Tests

Browser unit tests for the static JavaScript in `ocg-server/static/js`. They
run in headless Chromium through
[Web Test Runner](https://modern-web.dev/docs/test-runner/overview/) with
Mocha and the `@open-wc/testing` assertions, so modules load as real ES
modules and custom elements render in a real DOM.

## Running the Tests

```sh
# Install the dependencies and the browser (first run, or after an upgrade)
cd tests/unit
npm ci
npx playwright install chromium
cd ../..

# Run every test
just frontend-unit-tests

# Run some files (paths relative to tests/unit), or keep watching them
npm --prefix tests/unit test -- --group default --files "common/dom.test.js"
npm --prefix tests/unit test -- --group default --files "common/**/*.test.js" --watch
```

`--group default` keeps the run to the given files; without it the
[timezone groups](#timezone-groups) run their own files too.

`just frontend-unit-tests` also runs the `node --test` suites of the theme
lint (`tests/theme-lint`) and of the e2e scripts (`tests/e2e/scripts`), which
need no browser (the SMTP capture script suite needs `openssl` on `PATH`).
Format and lint the tests with `just frontend-fmt-and-lint`.

## What They Cover

- Unit tests prove the behavior of static JavaScript: pure helpers, DOM
  wiring, custom elements, HTMX event handling and alerts.
- Tests never read Askama template source, so a template that stops matching
  a module (a renamed hook, a missing custom element tag, a wrong script
  path) passes here. Template render tests, the static asset tests
  (`cargo test -p ocg-server router::tests::test_static_`) and the e2e suite
  cover those seams. There are two exceptions: plain script files under
  `ocg-server/templates/common/scripts/` have no Askama syntax, so tests may
  load them to exercise their behavior, and the runner itself reads
  `common/base.html` to find the vendored bundles (see
  [Vendored Libraries](#vendored-libraries)).
- They do not apply the Tailwind stylesheet. A test that depends on layout
  sets the styles it needs inline or reads a stylesheet on purpose, such as
  the docs shell tests that load `static/css/docs/shell.css`.
- Importing a module is not coverage of its behavior. Entry modules that only
  run top-level wiring, such as `common/app-init.js`, are exercised by the
  e2e suite instead of a mock-heavy unit test.

## Layout

- Test files mirror the module they cover:
  `ocg-server/static/js/common/dom.js` is tested by
  `tests/unit/common/dom.test.js`.
- Tests import application modules through the path the browser uses,
  `/static/js/...`. The test page's import map points `/static/` at
  `ocg-server/static/`, so the absolute imports between modules resolve too.
- Shared helpers live in `test-utils/` and are imported as
  `/tests/unit/test-utils/<file>.js`. Keep a helper next to its test until a
  second file needs it.

## Test Helpers

| File           | Helpers                                                    |
| -------------- | ---------------------------------------------------------- |
| `async.js`     | Microtask, animation frame and task waits, and deferreds   |
| `dom.js`       | DOM reset, path, scroll, listeners, viewport-bottom layout |
| `env.js`       | Dashboard-like setup combining the mocks below             |
| `forms.js`     | Validity UI stubs                                          |
| `globals.js`   | `mockSwal`, `keepAlertsVisible` and `mockHtmx`             |
| `htmx.js`      | HTMX event dispatchers, XHR mocks and `loadBundledHtmx`    |
| `lit.js`       | Lit component mounting and cleanup                         |
| `maps.js`      | `mockMapLibre`                                             |
| `media.js`     | `stubMatchMedia`                                           |
| `network.js`   | `fetch`, history, beacon, storage and visibility mocks     |
| `print.js`     | `window.print` mock                                        |
| `timers.js`    | Manual timers and `window` timer mocks                     |
| `wake-lock.js` | Wake lock mock and page visibility                         |

Every mock returns a `restore()` callback (or registers its own `afterEach`
hook, for the `use*` helpers). Restore each one in `afterEach` so a test
never leaks globals, listeners or DOM into the next.

### Lit Components

`mountLitComponent(tagName, properties)` and
`mountLitComponentWithAttributes(tagName, { attributes, properties })` append
the element to the document and wait for its first render. After changing a
property or dispatching an event, await `element.updateComplete` before
asserting. `useMountedElementsCleanup(...selectors)` registers an `afterEach`
hook that removes the mounted elements and resets the DOM.

Application modules and tests share one Lit instance: the runner resolves
their `lit` imports to the vendored bundle, the one the pages load. Package
imports keep their own resolution, so `@open-wc/testing` keeps its own Lit.

### Dashboard Environment

`useDashboardTestEnv({ path, withHtmx, withScroll, withSwal })` resets the
DOM, sets the location path and installs the requested mocks before each
test, and restores everything afterwards. It returns a reference whose
`current` holds the mocks of the running test (`env.current.swal.calls`,
`env.current.htmx.ajaxCalls`).

## Vendored Libraries

Pages load the vendored libraries (`ocg-server/static/vendor`) as classic
scripts that define globals, so application modules read `htmx`, `Swal`,
`EasyMDE`, `maplibregl`, `echarts` and `FullCalendar` from `globalThis`.

Stub the global by default. A stub records the calls a module makes and
returns the values the test chooses, which keeps the test on the module's own
logic:

- `mockSwal()` records every `Swal.fire` configuration and resolves with the
  result set through `setNextResult`.
- `mockHtmx({ ajaxImpl, triggerImpl })` records `htmx.ajax` and
  `htmx.trigger` calls. The `dispatchHtmx*` helpers send the HTMX lifecycle
  events a module listens to, with the `detail` the real library would send.
- `mockMapLibre()`, and local stubs for the editor, chart, calendar and QR
  scanner libraries, replace libraries that need a canvas, a camera or the
  network.

Load the real library only when the test is about the contract with it: how
a module's configuration renders in a real SweetAlert2 dialog
(`common/alerts.test.js`), or how real HTMX processes a response, swaps the
body or stores its history path (`loadBundledHtmx` with `installMockXhr`). A
test that loads a real bundle leaves it in the page, so it must not assume
the global is absent.

The paths of the vendored bundles come from `VENDOR_BUNDLES`, exported by the
virtual module `/__ocg__/vendor-bundles.js`. The runner builds it from the
script tags and the import map of `ocg-server/templates/common/base.html`, so
a vendor upgrade only edits the template:

```js
import { VENDOR_BUNDLES } from "/__ocg__/vendor-bundles.js";

script.src = `/ocg-server${VENDOR_BUNDLES.sweetalert2}`;
```

Classic vendor scripts are keyed by their file name before `.v`
(`htmx`, `sweetalert2`), and `lit` comes from the import map.

## Timezone Groups

Every test runs once in Chromium with the `en-US` locale and the timezone of
the machine. Tests whose result must not depend on the browser timezone also
run in a group with an emulated timezone. `web-test-runner.config.mjs`
defines them in `chartTimezoneGroups`: `dashboard/chart-config.test.js` runs
again in `Pacific/Auckland` and `America/Los_Angeles`, since chart buckets
must fall on the same UTC days on both sides of the date line.

To cover another timezone-sensitive module, add a group with its files and a
launcher created by `createChromiumLauncher(timezoneId)`. Run one group with
`npm --prefix tests/unit test -- --group <name>`.

## Coverage

`just e2e-js-coverage` runs the unit tests with `--coverage`, writes the lcov
report and the raw V8 coverage to `tests/unit/coverage/`, and merges it with
the raw e2e JS coverage of a run made with `OCG_E2E_JS_COVERAGE=1`. By default
it reads `tests/e2e/test-results/js-coverage/raw/`; pass `--e2e <dir>` to read
another run's folder, such as `tests/e2e/test-results-check/js-coverage/raw/`.
The recipe needs both `tests/unit` (with Chromium) and `tests/e2e`
dependencies installed (`npm ci`, since the merger imports
`monocart-coverage-reports` from `tests/e2e`). See `tests/e2e/README.md`.
