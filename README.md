# VRC Recognizer

This repository contains a local website session recording and replay application, currently named Sidhant in the source. Despite the repository name, the current application does not perform speech recognition.

## Run locally

Requires Node.js 24 or newer and npm.

```sh
npm ci
npm run local
```

Open `http://127.0.0.1:4000` for the dashboard. The optional sample sites run at `http://localhost:3100` and `http://localhost:3001`. Create a local account, register a sample site, then use its generated link to grant recording consent and try the demo.

The standalone test page is served by either sample site at `/test.html`. It exercises session recording, interactions, and intentional test errors.

## Useful commands

| Command | Purpose |
| --- | --- |
| `npm run build` | Build the dashboard and browser SDK |
| `npm start` | Build and run the main service |
| `npm run typecheck` | Check TypeScript types |
| `npm test` | Run unit and integration tests |
| `npm run e2e` | Run the end-to-end browser exercise |
| `npm run test:browser` | Run opt-in browser tests |

## Project layout

- `apps/api`: local API, database, and WebSocket service.
- `apps/dashboard`: the React dashboard.
- `packages`: browser SDK, analytics, replay, and automation modules.
- `fixtures`: optional local sample websites and the test page.
- `docs`: SDK, API, privacy, and verification notes.

Data is stored locally under `var/`. Use synthetic data only, keep the service on loopback, and do not expose it to a public network. See [the SDK guide](docs/sdk.md), [API notes](docs/api.md), and [verification status](docs/status.md) for details and limitations.