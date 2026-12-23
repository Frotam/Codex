# Browser integration suite

From the project root, after `npm ci`, run the following on a development machine with permission to bind loopback ports and launch Playwright browsers.

```sh
npx playwright install chromium
npm run e2e
```

This opt-in command builds the SDK directly from source with the same esbuild options as `npm run sdk`. It does not require a running dashboard or fixture server. It creates its own temporary SQLite database, generated accounts and three ephemeral loopback listeners. It starts new disposable browser profiles. It does not connect to the desktop browser, the normal database, registered customer sites or third-party services.

For an additional compatibility check, install the corresponding Playwright engine and run `AUTOMATION_BROWSER=firefox npm run e2e` or `AUTOMATION_BROWSER=webkit npm run e2e`. These are available test configurations. A passing result requires a completed run on that engine.

## What the suite checks

1. Register two local administrators in separate organisations, register the storefront and notes site, and compare the exact script bytes received by each browser.
2. Verify the pre-consent boundary and start recording through each fixture’s consent control. Check two independent storefront visitors and one notes visitor in the live API.
3. Exercise real clicks, route changes, scrolling, form interaction, technical timings, a controlled script exception and an intentional HTTP 503. Verify scoped WebSocket delivery and refusal of cross-organisation requests.
4. Inspect the outgoing batches, stored event API and decompressed recording chunks for dummy secrets, private regions, excluded routes and configured selectors. Require a full snapshot and native DOM mutations from each site. This verifies recording content. Visual playback and timeline scrubbing are separate dashboard checks.
5. Stop the test backend while the fixture remains open. Submit a bounded burst of custom events through the SDK, verify failed delivery and rate-limited retries, and check that normal fixture interactions still work. Restart the test backend on the same port and verify persistence.
6. Derive a draft from the clean storefront session. The test approves only the expected **Save Horizon** and **Saved** clicks followed by a wait for `/saved` on the generated storefront. It adds a visible-text assertion, verifies the approval gate and checks the report and screenshot flags. It also runs a limited quality check against that fixture. No visitor state is imported.

The script returns a nonzero status on any failed assertion. It closes the servers and browser and removes the temporary directory on normal exit or a handled failure. If Chromium reports a process permission error, the browser scenarios have not run. Check the host’s process permissions and Playwright installation.

## Reading the measurements

The final JSON describes a single short run. Arrays use storefront profile one, storefront profile two and notes profile, in that order. The following figures are development targets for these small fixtures on loopback. They are not throughput or production guarantees.

| Field                        | Definition                                                                                                                                               | Initial local target                |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------- |
| `sdkBytes`, `sdkGzipBytes`   | Minified bundle size and its gzip-compressed size in bytes. The local server uses gzip when the browser accepts it.                                               | Below 100 KiB gzip                  |
| `consentToSnapshotMs`        | Browser time from the consent click to the SDK’s first full snapshot event, including configuration retrieval.                                           | Below 1 second                      |
| `clickToSignalMs`            | First measured storefront click timestamp to the matching authenticated WebSocket message, including batching.                                           | Below 2 seconds                     |
| `summaryFetchMs`             | HTTP request through JSON decoding for the two-session site summary.                                                                                     | Below 500 ms                        |
| `recordingFetchMs`           | Time to retrieve and decode all recording pages. Excludes player initialisation and paint.                                                               | Below 1 second per short session    |
| `gzipRecordingBytes`         | Sum of compressed recording chunks in SQLite. Excludes SQL metadata, indexes and analytic events.                                                        | Below 1 MiB per short session       |
| `activity`                   | POST count, transmitted event count and observed rate including rrweb frames, before the outage. Each request carries at most 100 events.                | Fewer POSTs than events             |
| `longTasks`, `longTaskMs`    | Main-thread long tasks on the entire fixture page during observation. A null value means unsupported. These measurements include the fixture’s own work. | Investigate any repeated long tasks |
| `outagePostAttempts`         | SDK POST requests observed from shutdown through roughly 2.35 seconds after the first delivery failure.                                                  | At most 5                           |
| `workflowMs`, `pagesChecked` | Independent browser run duration, then number of pages inspected by the separate site check.                                                             | At most 45 seconds and 4 pages      |

For isolated main-thread overhead measurements, profile equivalent interactions with and without the SDK. This short functional suite cannot attribute all browser work to the recorder.
