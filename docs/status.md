# Verification report

**14 December 2026 · Local prototype 0.1.0 · macOS, Node 25.6**

The platform ran independently, with a registered storefront and a journal served on separate loopback origins. No customer application was supplied. Verification used the two sample websites, a temporary QA database and isolated test fixtures. The delivered workspace was started with an empty database. All observed visits below belong to testing.

**Build and tests.** A clean locked dependency installation, production build and TypeScript check passed. The default test suite finished with **24 passed, 0 failed, 1 skipped**. The skipped case exercises Playwright in a separate process. The Mac launcher started the platform and both fixtures. The dashboard and isolated player returned HTTP 200. The account endpoint rejected an unauthenticated request with 401. Decompressing the served gzip SDK reproduced the build byte for byte.

## Feature tracker

| Phase | Status | Evidence and scope |
| --- | --- | --- |
| 1. Foundation and connectivity | Tested and working | Account, organisation and site registration, migration, SDK collection, authentication, origin checks, duplicate delivery, summary updates and data separation in local tests. |
| 2. Recording and replay | Tested and working for the exercised pages | Stored full snapshots and mutations. Played the storefront, sought to a later state and inspected the journal live. Checked redaction markers in storage and outgoing test payloads. Rich media, cross-origin frames and arbitrary DOM layouts have limited fidelity. |
| 3. Live intelligence | Partially supported | Observed separate simultaneous tab sessions, connection signals, route changes and live reconstruction. Status transitions have automated coverage. Full concurrent browser-profile coverage remains pending. |
| 4. Behaviour analytics | Tested and working for the sample | Clicks, depth, journeys, an ordered funnel and repeated-click rules were exercised. Heatmap coordinates depend on layout. Engagement and interaction flags are heuristics. The editor saves one ordered path funnel per site. |
| 5. Technical intelligence | Tested and working for supported signals | A script exception and an HTTP 503 appeared in separate groups with session links. Timing views used available browser observations. Metric availability depends on browser APIs and page lifetime. |
| 6. Workflow editing and storage | Tested and working | Recorded steps converted to a draft. Saving and review were exercised. Tests cover editor state, authorisation, version checks, denied actions, retention and launch failure handling. |
| 6. Browser execution | Implemented but unverified | Fresh browser execution, runtime assertions, screenshots, cancellation, reruns and comparison with the original issue require a successful Playwright run. |
| 7. Investigation | Partially supported | The evidence panel linked errors to preceding clicks. Similarity, incident grouping and scoping have test coverage. Limited approved quality checks are implemented but unverified. The provider interface supports future extensions. |
| 8. Reliability | Partially supported | Clean installation, startup, redaction, isolated identities, timestamp ordering, deduplication, retry bounds, HTTP outage recovery and small local measurements passed. Compatibility and volume testing remain open. |
| Browser integration suites | Blocked | The macOS process sandbox denied Chromium startup at its Mach port registration. Separate WebKit and Firefox launch attempts also stopped. The Playwright end-to-end scenario did not execute. |
| Customer app integration | Not started | No customer repository was available. The [installation instructions](../README.md#connect-an-existing-application) cover the required site-specific changes. |
| Production operations and external AI | Not started | No deployment, external AI calls, compliance audit, load qualification or shared production service. |
| In progress | None | No active implementation or background test remains. The pending verification items above require a suitable browser host or a supplied site. |

## Requested local scenarios

| # | Check | Observed result |
| --- | --- | --- |
| 1 | Basic integration | Registered the two local origins and used one browser bundle with different site IDs. The dashboard received site-specific visitor, session and initial page data after consent. |
| 2 | Interactions | Clicks, scrolling, form activity and SPA navigation appeared with automatically derived element labels and fingerprints. Repeated clicks on Horizon produced both repeat and rapid-click findings. |
| 3 | Historical replay | The player reconstructed Studio prints. Seeking to the saved route showed Horizon and Tidal in the changed page. Playback advanced and the timeline selected events. Pixel-perfect media, pointer and scroll accuracy across other pages remains unverified. |
| 4 | Real time | Two storefront tabs shared a visitor and had separate sessions on different routes. Field Notes moved from the entry page to the field guide in both graph and viewer. Separate DOM environments produced independent visitors. Idle, disconnect, timeout and explicit end were checked with deterministic timestamps. Multiple independent full browser profiles remain unverified. |
| 5 | Heatmaps | The storefront showed recorded click locations over a snapshot and reach by depth. Aggregation checks covered device cohorts. Movement capture and aggregation are present. Fine alignment across complex responsive layouts remains unverified. |
| 6 | Technical errors | The sample's controlled JS exception and failed request appeared in one affected session and two issue groups. The investigation linked nearby clicks and the recording. Proximity alone cannot prove causation. |
| 7 | Workflow | Converted a real recording to an 11-step draft, saved it and inspected review with approval unchecked. The opt-in execution case is blocked at browser launch. No successful run, screenshot, reproduction or scan is claimed. |
| 8 | Independence | A print storefront and a structurally different journal sent recordings to separate sites. Historical reconstruction was checked on the storefront and live reconstruction on the journal. The storefront moved from port 3000 to 3100 during testing to leave 3000 available. A visit on the final port also recorded successfully. |
| 9 | Tenant isolation | Two independent accounts and organisations could not read one another's scoped sites, sessions or recording data. Unauthorised WebSocket subscriptions were refused. A public SDK ID carries no read privilege. |
| 10 | Backend outage | A real HTTP listener was stopped with two jsdom clients using the built SDK. The host button continued updating. A queued click reached its original session on restart. Transport tests covered bounded queues, stable IDs and backoff. A separate full-browser outage run remains pending. |
| 11 | Privacy | Marker checks over six browser sessions found no dummy password, form-text, private-region, blocked-selector or query-token markers in metadata or decompressed recordings. Isolated SDK tests also inspect outgoing data, excluded routes and mutations. These samples cannot certify arbitrary page content. |

**A reproducible dashboard check.** In the temporary storefront dataset, the saved sequence from `/` to `/saved` counted 3 completions out of 5 starting sessions, or 60%. These observations are absent from the user database. A new installation will reflect only its own traffic.

## Measurements and initial development targets

This small run used one machine on loopback. The six ordinary browser visits included development iterations. They lasted 3.7–530 seconds and produced 423 accepted events, including 196 recording frames and 23 clicks. Separate benchmark data was confined to memory. The observations do not estimate production capacity.

| Measurement | Result | Local target or interpretation |
| --- | --- | --- |
| Shared SDK | 218,772 bytes minified, 71,844 bytes gzip | Below 100 KiB gzip |
| Consent to first full snapshot | 75 ms in the isolated browser benchmark, including configuration loading, with the script already loaded | Below 1 second |
| Synchronous button click time | Mean 0.133 ms with recording off and 0.430 ms with it on. Added mean 0.297 ms. Respective p95 values 0.2 and 0.6 ms. | Under 2 ms added mean on this small DOM |
| Main-thread long tasks | 0 in both measured click windows | Investigate repeated tasks of 50 ms or more |
| Collection frequency and requests | 99 accepted events including 62 frames in 4.926 seconds, about 20 events/s under artificial click traffic. One SDK GET, one config GET, one preflight and four batch POSTs. | Fewer POSTs than events. Counts exclude the benchmark report and dashboard traffic. |
| Compressed recording size | 4,261–14,619 bytes per sample session | Under 1 MiB per short fixture session. Excludes SQLite, indexes and event metadata. |
| Ordinary click to API receipt | Median 715 ms, range 90–979 ms across 23 clicks | Under 2 seconds on loopback |
| Benchmark click to signal | 921 ms from the first recorded click to receipt by an authenticated WebSocket subscriber | Under 2 seconds. Dashboard refresh and paint are additional. |
| Summary fetch and JSON decode | Median 4.33 ms, p95 8.45 ms for five storefront sessions | Under 500 ms |
| Recording fetch and JSON decode | Median 2.02 ms, p95 3.49 ms for 65 frames | Under 1 second per short session |
| Initial dashboard render | 411 ms for a signed-in, four-session overview | Under 1 second. One navigation to the first data update plus two animation frames. |
| First reconstruction | 204 ms from player mount to first reconstructed snapshot for the 65-frame session | Under 1 second. One observation, excluding time before the player mounted. |

The HTTP timings use 20 warm Node requests for each endpoint after a warm-up request. Browser times use the local machine's clock. The browser benchmark measures a counter button with 30 scripted clicks before and 30 after collection begins, at roughly 80 ms intervals. It includes the synchronous DOM update and event listeners. It cannot attribute asynchronous mutation processing, paint or all page CPU cost to the SDK. Test again with realistic DOM sizes, bandwidth and hardware before setting deployment budgets.

## Repeat the checks

1. Follow the [README](../README.md) and run `npm run build`, `npm run typecheck` and `npm test`.
2. For browser measurements without Playwright, run `npm run benchmark`. Open the printed one-use URL in a foreground tab. Choose **Run benchmark and allow test recording**. Leave it untouched until the JSON report appears. Press Control-C to discard its in-memory database. Each run needs a fresh process. For dashboard timing, sign in and load the root with `?timings=1`.
3. On a host permitting browser launch, run `npx playwright install chromium`, `npm run test:browser` and `npm run e2e`. The [suite guide](e2e.md) describes the generated fixtures and the independent profile, outage, workflow, preview and quality checks. Use [automation guidance](automation.md) for a manual approved run against a disposable local site.
4. For the actual customer application, validate consent and exclusions in the rendered UI, transmitted events, storage and replay before considering wider use. Retest on each supported browser and device class.
