# Browser SDK

## Install

Register the customer site's exact origin in Sidhant. The scheme, hostname and port must all match. Run `npm run sdk` to rebuild the browser bundle. The API serves the generated IIFE at `/sdk.js`. Copy the installation tag from site settings into the customer page's head. For a local test site it looks like this.

```html
<script async crossorigin="anonymous" src="http://127.0.0.1:4000/sdk.js"
        data-site-id="REPLACE_WITH_REGISTERED_ID"
        referrerpolicy="no-referrer"></script>
```

The script is framework-independent and does not require custom element IDs. It expects a modern, secure browser context, including loopback, with Web Crypto, Fetch and MutationObserver. Use a separate hostname such as `localhost` for the customer page. Keep this prototype on your own computer. A remote visitor's loopback points to their computer. CSP must allow the script origin under script-src and connect-src.

## Permission

Loading the file only exposes the public API. It does not start tracking or request the site's configuration. From your own consent UI, call the following function **after** recording is permitted. Recheck consent each time the SDK becomes ready, including after navigation.

```js
function onRecordingPermissionGranted() {
  if (window.Sidhant) window.Sidhant.start()
  else window.addEventListener('sidhant:ready', () => {
    // Recheck your consent flag here if permission may have been revoked.
    if (hasRecordingPermission()) window.Sidhant.start()
  }, { once: true })
}
```

Replace `hasRecordingPermission()` with your application's consent check. On withdrawal call `window.Sidhant?.stop()`. For an already authorised, isolated test fixture only, setting `data-consent="granted"` on the script opts in at load. Do not use this as a substitute for permission.

| API | Effect |
| --- | --- |
| `start()` | Loads the public configuration. Starts the recorder and telemetry when permitted. Repeated calls while running are ignored. |
| `pause()` | Stops instrumentation, aborts in-flight collection requests and discards pending events. Keeps the last session checkpoint. |
| `resume()` | Reloads configuration and starts a new snapshot, resuming a valid checkpoint. |
| `stop()` | Pauses and clears local identifiers. It does not retract previously delivered events. Administrative deletion is separate. |
| `track('help_opened')` | Emits a short event name only, without arbitrary metadata. |
| `identify(opaqueId)` | Emits a site-scoped SHA-256 digest as a custom event. Use an opaque, random test ID. Never supply names, emails, account secrets or credentials. A hash can still be linkable. |

The SDK supports one site per document. Duplicate installation does not duplicate listeners. It uses a localStorage visitor UUID and sessionStorage checkpoint per site when available. Web Locks prevent a tab cloned by an opener from reusing a live recording. Without Web Locks, separation is best effort and opener tabs prefer a fresh session. Storage denial degrades to memory-only tracking. A new interaction after inactivity starts a fresh session. Ten-second heartbeats do not extend the inactivity timer. The SDK sends an end event on observed timeout. Closing or pausing a tab can lose its last events. The server estimates status from timestamps.

## Privacy and replay

Use synthetic input in the local prototype. The default SDK masks all form values, blocks passwords, one-time-code and payment autocomplete fields, editable areas, embedded frames, `[data-private]`, `[data-recording-block]` and `.rr-block`. Add sensitive region selectors in site settings before allowing recording. Invalid CSS selectors prevent collection. Excluded path prefixes apply before events enter the queue. A SPA can leave the previous DOM mounted after a path change. Entering an excluded path therefore suspends DOM capture until a fresh page load or an explicit pause and resume after the private content is gone. Non-recording telemetry can resume on a permitted path.

Query strings and fragments are discarded. Path parameters, public DOM text, readable CSS, IDs, class names, control labels and error messages are filtered heuristically. Arbitrary sensitive information in those channels cannot be reliably recognised. Enable text masking, exclude sensitive routes and mark private regions, including any mirrored form output, before testing. Label-based workflow locators may become unavailable when text is masked. Reload after changing privacy controls. Already received data is not transformed retroactively.

The same allowlist for supported rrweb records is applied in the browser and API. Active content, resource URLs, custom plugins, arbitrary data attributes and input values are excluded. The replay frame must still enforce script, network and interaction isolation. External assets, iframes, canvas, some CSS and complex shadow-tree changes have limited fidelity. Generated control selectors, classes, positions and accessible labels are hints. A recording node number only has meaning within that recording.

## Delivery and measurements

See [the API reference](api.md) for payloads, endpoints and limits. Pointer samples are throttled to the configured interval and scroll telemetry to approximately 150 ms. Each point uses document coordinates at collection time. Depth is the percentage of document height visible through the bottom of the viewport, rounded to a whole percent. Route changes use the pathname. Query-only and hash-only transitions are intentionally not tracked as separate pages.

Recordings are sampled per session. The queue stores scrubbed JSON only in memory. It holds at most 300 events and 4,000,000 encoded bytes. A normal batch waits 900 ms and carries up to 100 events or 2,000,000 encoded event bytes. Oversized events are dropped, so very large snapshots may be unavailable. Temporary delivery failures retry the same IDs up to six total attempts with exponential backoff. Backpressure drops excess events and requests a new full snapshot after recovery when practical. Hidden pages try a small keepalive flush. Requests omit credentials and referrers. A configuration outage never blocks the host UI.

JavaScript errors and unhandled rejections include available sanitised messages and frame locations. Fetch and XMLHttpRequest failures include a pathname and status, with zero indicating an unclassified network failure. Bodies, cookies and headers are never requested by the SDK. Cross-origin opacity, aborts and browser restrictions can limit visibility. The SDK wraps fetch, XMLHttpRequest.open and History methods while enabled. Integrations with other wrappers need application-level testing.

Navigation timing reports DOMContentLoaded and Load at their event end offsets. Resource reports the mean duration of positive non-collector resource timings observed after load. The web-vitals library supplies TTFB, FCP, LCP, INP and CLS where supported. Durations use milliseconds. CLS is unitless. Metrics can arrive when a page becomes hidden, and only while the document's initial path remains current. Some measurements may be unavailable if consent is delayed, navigation is fast or the browser lacks a required API.

Run `node --import tsx --test packages/sdk/*.test.ts` for isolated privacy, queue and jsdom integration checks. Run `node --import tsx --test packages/sdk/browser.spec.ts` for the separate Chromium and loopback suite on a machine with Playwright installed and browser launch permission.
