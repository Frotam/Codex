# Local service contract

Run the service using the root README. The default dashboard origin is `http://127.0.0.1:4000`. The TCP listener uses IPv4 loopback only. The host header must match the listener port on `127.0.0.1` or `localhost`. Browser administration and WebSocket requests must come from the dashboard origin itself. Use a separate hostname for the customer app, for example `http://localhost:3000`. HTTP cookies are shared across ports on the same hostname.

JSON requests use `Content-Type: application/json`. Successful GETs, updates and deletes return 200. New accounts, organisations and sites return 201. Failures have the form `{"error":"..."}`. Invalid input returns 400, missing login 401, denied origin or disabled tracking 403, invisible or unknown objects 404, duplicate account or mismatched session 409, oversized body 413 and rate limits 429. Admin requests are capped at 256 KiB. Compressed request bodies are disabled.

## Accounts and administration

Each local account can create its own organisations. Registration is open to users of this computer. No shared default password or admin key is bundled. Passwords are hashed with per-user salt and scrypt. Only the SHA-256 digest of a random 32-byte login token is stored in SQLite. The 12-hour HttpOnly, SameSite=Strict cookie is scoped to `/api`. Keep the HTTP development service on a trusted machine. Do not expose it via a proxy, tunnel or shared LAN. Registration and login share a limit of 30 attempts per address per minute.

| Method | Endpoint | Request or result |
| --- | --- | --- |
| POST | `/api/register` | `{name,password}`, name 2–64 characters, password 8–128. Sets cookie and returns workspace. |
| POST | `/api/login` | Same body and return shape. |
| GET | `/api/me` | Workspace `{user:{id,name},orgs:[{id,name}],sites:[Site]}` scoped to memberships. |
| POST | `/api/logout` | Invalidates the login and clears its cookie. |
| POST | `/api/orgs` | `{name}` returns `{id,name}`. Creator becomes a member. |
| POST | `/api/sites` | `{orgId,name,url}` plus optional editable fields. Requires membership. Returns Site with generated public ID. |
| GET | `/api/audit` | Latest 200 account and membership-scoped audit entries with actor, action, IDs and timestamp. |

The site base path below is `S = /api/sites/:siteId`. Every endpoint beneath it first validates the login and queries the site joined to that user's memberships. URLs must use HTTP(S), without embedded credentials, queries or fragments.

| Method | Endpoint | Request or result |
| --- | --- | --- |
| GET | `S` | Site `{id,orgId,name,url,origins,enabled,retentionDays,config,settings,lastEvent}`. |
| PATCH | `S` | Editable fields are name, url, origins, enabled, retentionDays (1–3650), config and settings. Partial config merges. Settings replaces the JSON object, so send all saved rule, funnel and issue state. Returns the updated Site. |
| DELETE | `S` | Cascades to site-owned visitors, sessions, events, recording chunks and automation data. Returns `{ok:true}`. Audit history retains the actor and action with a null site reference. |

Defaults are enabled tracking, 30-day retention, empty settings and the URL's exact origin. A URL origin change without explicit origins replaces the allow-list with that one origin. Origin inputs are normalised with the URL API. `lastEvent` is the latest server receipt time for newly accepted events, or null. A successful SDK download alone never marks a site as connected.

## Collection

The same `GET /sdk.js` is public to all sites. The SDK uses no credentials. See [SDK notes](sdk.md) for installation, consent and masking.

| Method | Endpoint | Request or result |
| --- | --- | --- |
| GET | `/public/config/:siteId` | `{enabled,config}`, with no admin settings, credentials, visitor IDs or recordings. |
| OPTIONS | `/public/events` | Browser preflight for registered origins. Allows JSON POST with no credentials. |
| POST | `/public/events` | Envelope below. Returns `{accepted:number}` for newly stored events. |

Configuration fields are `sampleRate` (0–1, default 1), `timeoutMinutes` (1–1440, default 30), `moveMs` (50–60000, default 200), `block` (CSS selector array), `exclude` (path prefix array), and `maskText` (default false). Sample rate zero suppresses native recordings. Input masking remains enabled independently. Reload the customer page to fetch a changed client configuration. Disabling tracking denies further ingestion immediately.

The browser supplies an Origin header. Preflight requires a registered origin. Both configuration and ingestion require that exact origin in this site's allow-list. Origin alone cannot authenticate a sender, and a public site ID grants no read access. Non-browser clients can forge headers. The local prototype applies fixed one-minute limits of 1200 public requests per address and 600 event batches per site and address. All tabs on loopback share an address.

```ts
type Batch = {
  siteId: string
  sessionId: string
  visitorId: string
  device: 'Desktop' | 'Mobile' | 'Tablet'
  browser: string
  sdkVersion: string
  events: Array<{
    id: string
    v: 1
    ts: number
    seq: number
    type: string
    route: string
    w: number
    h: number
    data: object
  }>
}
```

Times are epoch milliseconds. `ts` comes from the browser. `received` is added by the server. Sequence values are per session and need not be contiguous. IDs are unique within a site. Batches can contain 1–100 events within 2 MiB. An individual event with a timestamp outside retention or over 60 seconds in the future, an excluded route, or an unsupported recording frame is dropped. Other schema violations reject the batch. Payload schemas whitelist fields and scrub routes and text. Recordings pass through the same inert-node scrubber as the SDK. CSS selectors must be applied in the customer's live DOM, which cannot be fully reconstructed at ingestion. Test privacy controls against your actual pages before collecting data.

| Event types | Allowed payload |
| --- | --- |
| start, heartbeat, page, route | Document width and height plus visible depth in percent. |
| click, move, scroll | Document coordinates x/y, dimensions, depth and optional element fingerprint. |
| focus, blur, form | Element fingerprint. Form action is change or submit. No form values. |
| js_error, network_error | Message, optional sanitised stack, path and HTTP status. |
| metric | Name and numeric value. |
| visibility, end | Visible or hidden state, or an empty end payload. |
| custom | Name and optional pseudonymous digest. |
| record | Supported, scrubbed rrweb event object with numeric type, timestamp and data. |

## Session queries and live data

| Method | Endpoint | Result |
| --- | --- | --- |
| GET | `S/summary?since=0` | `{sessions,events,truncated}`. Up to 2,000 latest sessions whose last client timestamp is at or after since. Up to 25,000 latest non-recording events at or after since, returned chronologically. A session can span the range boundary, so session counters describe the full session. |
| GET | `S/sessions` | `{sessions,total}`. Query filters are since, minMs, maxMs, minClicks, device, route (any visit), errors (yes/no), q (ID, visitor, browser, entry, last route), offset and limit (1–200, default 50). |
| GET | `S/sessions/:id` | `{session,events}` with the complete non-recording timeline ordered by client time then sequence. |
| GET | `S/sessions/:id/recording?after=0` | `{records,cursor,more}`. Continue with the returned cursor until more is false. Cursor tracks server insertion order so late frames remain discoverable. Sort records by native timestamp for historical replay. Each response stops after 500 records or passing 2 MB of uncompressed payload. |
| DELETE | `S/sessions/:id` | Deletes the session and its event and recording data. A still-running SDK can start sending data again. |
| GET | `S/live` | Up to 2,000 recently connected active or idle sessions. |
| WS | `/api/ws?siteId=...` | Read-only signals `{sessionId,types:string[]}` after a successful commit. Use the same-origin dashboard cookie. Refresh summary or incremental recording pages on receipt and after reconnect. |

Signals omit raw events. The server verifies the Origin, login and membership during upgrade and again before delivery. Expired or revoked access closes the stream. Backpressure can drop notifications, so the SQL store remains authoritative.

Session projections contain id, visitorId, device, browser, sdkVersion, start, last, received, lastActivity, activeMs, entry, route, pages, clicks, scrolls, errors and status. Duration is last minus start, including heartbeats. Active time estimates the elapsed intervals between start, page, route, click, scroll, move, focus, blur, form and custom events, with each interval capped at 30 seconds. Errors count both JS and network failures. Pages count initial views and route changes. Status is ended after an explicit end or the configured inactivity limit. Otherwise a delivery gap over 45 seconds gives disconnected, a hidden tab or 30 seconds without activity gives idle, and the remaining sessions are active. These are estimates. A background or suspended browser can delay heartbeats.

## Persistence and maintenance

`DB_PATH` defaults to `var/sidhant.sqlite`. SQLite uses WAL and foreign keys. Ordered schema migrations in `apps/api/db.ts` run transactionally on startup. Back up the database with the service stopped before changing versions. Events use a composite site/event primary key. Retries do not double count. Late arrivals trigger a projection rebuild from one session's ordered metadata. Each supported recording frame is stored separately in a gzip chunk. Session summary and list queries never decompress recordings. Page, error and performance SQL views derive from the event log. Additional analytics use authorised event projections rather than stored synthetic traffic.

Pruning runs on startup, hourly and after a shorter retention is saved. Whole sessions are removed when the start falls outside retention, including a session spanning the cutoff. The same cutoff applies to execution history. Orphan visitors and expired logins are purged. Administrative audit entries are retained up to 90 days. Site deletion does not erase independent backups. SQLite is local plaintext storage. Use a trusted machine and restrict access to the database directory.

Run `node --import tsx --test tests/api.test.ts` to check the database projection, status rules and a temporary in-memory loopback service with two isolated users. [Automation endpoints](automation.md) use the same scoped router.

## Analytics and investigations

The following read-only GET routes use the same authenticated site base `S`. Analytics filters accept `since` as an inclusive epoch-millisecond lower bound. Detailed projections query up to the latest 25,000 eligible events per endpoint. Check `truncated` and narrow the range if necessary. The dashboard also shares local grouping and distribution functions with these routes. A truncated summary and a dedicated detail query can cover different windows.

| Endpoint | Result and interpretation |
| --- | --- |
| `S/analytics` | Sessions, distinct anonymous visitors, active visitors, affected sessions, average duration and active time in ms, page views, interactions, errors, top pages, devices, browsers and elements. Totals use all matching rows. Only element ranking uses the click sample cap indicated by `elementsTruncated`. |
| `S/heatmap?route=%2F` | Exact sanitised route required. Optional `device` and `minSamples` (default 1). Returns device and viewport cohorts with click and movement points, element counts and scroll reach. |
| `S/journeys` | Optional `sessionId` and `visitorId` filters. Returns observed paths, route nodes, directed transitions and funnel steps. |
| `S/errors` | Groups include key, latest message, type, resolved status, total occurrences, distinct sessions, routes, first and last timestamps and up to 25 recent links. The status is managed by adding or removing the key in `settings.closed`. |
| `S/performance` | Groups by measured metric, page and device. Returns count, distinct sessions, mean, nearest-rank p50/p75/p95, peak session timestamp and UTC daily averages. Missing metrics are omitted. |
| `S/sessions/:id/investigation` | Returns `{sessionId,facts,correlations,related,limitations,runs}`. The retained session is inspected independently of the dashboard range. Every correlation includes `message`, the evidence timestamp `ts`, the error timestamp `errorTs` and related session IDs. |

The analytics endpoint counts sessions by last event, page views by page and route events, and interactions by clicks, scroll samples and safe form events. Empty populations have null means. Element grouping favours test identifiers, then IDs, selectors and eligible labels. A repeat session records more than one click on the same fingerprint. A repeated click does not imply frustration.

The heatmap endpoint separates compact (under 768 px), medium (768–1199 px) and wide (1200 px and above) viewport widths for each device. Point coordinates are fractions of measured document dimensions. Samples missing valid dimensions are excluded from point arrays. Scroll reach is the share of sessions with measured depth that reached at least the indicated percentage, based on the furthest visible bottom edge. Each layer checks its own contributing session count before exposing points or bands. Layout changes within a cohort can still affect alignment. Pointer movement does not establish attention.

Journey edges count observed page transitions, including loops. Relative frequency divides traversals by all outgoing traversals from the source. Mean transit time uses adjacent page timestamps. Error counts reflect errors on the source page before the next recorded transition. A last observed page can be part of an ongoing session. Optional `settings.funnel` is a sequence of route strings. Other pages may appear in between. Step fractions use the number reaching the first step as the denominator, with null when no sessions reached it. `leftBeforeNext` is the number without a later match, including incomplete sessions.

Network groups compare the HTTP status and resource path with numeric path segments normalised. JavaScript groups compare the normalised error message and first available source path. The original sanitised details stay attached to occurrences. Similarity cannot establish a common cause. The deterministic investigation provider links each error to the closest preceding click up to 5 seconds earlier. Without such a click, `ts` equals `errorTs`. Similar incidents draw on up to 25,000 recent errors matching an indexed fingerprint from other sessions on this site. Results include up to 100 latest correlations, 20 related sessions, 10 examples per correlation and 25 linked workflow runs. `Investigator` in `apps/api/investigation.ts` defines the optional provider interface. There is no remote analysis service. Recorded content must always be treated as untrusted evidence.

The performance view shows reported samples only. CLS is unitless. Navigation, resource and paint timings and interaction latency use milliseconds. Resource represents a page observation of mean resource duration, not the total load time. The trend spans the first and last observation and uses equal time bins. Empty intervals have no bars. Clicking a bar opens the session corresponding to that bin's nearest-rank 75th percentile. The page table links to the largest value in each page and device group. Small samples do not establish a trend.
