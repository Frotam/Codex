# Supervised sandbox testing

A historical replay reconstructs past DOM events offline. **Approve and run** starts a new, temporary Chromium profile on a disposable development site. It never imports recorded cookies, local storage or form values. The dashboard requires a saved definition, review of all steps and an approval for every execution. Only test sites you control, containing disposable data, belong on the allowlist.

## Contract and limits

All routes below require a dashboard login and organisation access. Prefix each path with `/api/sites/{siteId}`. The server derives the origin from that site. A public tracking ID cannot start tests.

| Request                      | Body or response                                                                                |
| ---------------------------- | ----------------------------------------------------------------------------------------------- |
| GET /workflows               | `{allowed, workflows}`                                                                          |
| POST /workflows              | `{name, startPath, sessionId?, steps}` → saved definition with ID and revision                  |
| PUT /workflows/{id}          | Same definition plus current `version`. Stale edits return 409.                                 |
| POST /runs                   | `{workflowId,version,approved:true,values:{}}` or `{scan:true,approved:true}` → 202 with run ID |
| GET /runs                    | Latest reports, optionally filtered by `?sessionId=...`                                         |
| GET /runs/{id}               | Run details, ordered steps, expected and actual outcomes, technical observations                |
| GET /runs/{id}/images/{step} | Authorised JPEG preview, indexed from zero                                                      |
| POST /runs/{id}/stop         | Cancel a running job                                                                            |

Configure `TEST_ORIGINS` as a comma-separated list of exact loopback origins. Defaults are `http://localhost:3100,http://localhost:3001`. A match against both the registration and the server allowlist is mandatory. Keep the dashboard and any sensitive local service off the list. Save only public element labels and safe paths. Use synthetic inputs, never secrets or personal data. Fill and select steps reference a runtime test value by name.

## Try a workflow

1. Run `npx playwright install chromium` once on the development machine. Start the independent fixtures and dashboard. Register the sample at `http://localhost:3100`.
2. In the sample, allow recording, click **Save print** on Horizon, then **Saved**. Wait for the last navigation to appear in Sidhant before choosing **Stop recording**. Stopping discards any unsent events. Open the recording in Sidhant and create a workflow. You can also start from **Workflows** without a recording.
3. Check that the first click uses role `button` with accessible name `Save Horizon`. Check that the second uses `link` with name `Saved`. The following wait should expect `/saved`. Add an **Assert visible text** step for `Saved prints`.
4. Save the workflow, select **Review run**, inspect each step, and approve the disposable test. Inspect the result, screenshot and technical observations. Every rerun reviews the current saved revision. Failed executions remain in **Run history**.
5. **Site checks** provides a separate approval screen for the registered entry page and up to three eligible same-origin links. It reports HTTP responses, title and language presence, heading counts, missing image alternative attributes, blocked resources and browser errors. A successful request can still yield a page with missing metadata.

For API use, this is a complete definition for the first interaction and an outcome check.

```json
{
  "name": "Save a print",
  "startPath": "/",
  "steps": [
    { "action": "click", "target": { "role": "button", "name": "Save Horizon" } },
    { "action": "assertText", "arg": "Horizon saved to your collection" },
    { "action": "screenshot" }
  ]
}
```

### Step contract

| Actions                                    | Fields                                                                                                  |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------- |
| `navigate`, `waitUrl`, `assertUrl`         | `arg` is a local pathname, for example `/saved`.                                                        |
| `click`, `check`, `uncheck`, `waitElement` | `target` names a unique control or element.                                                             |
| `fill`, `select`                           | `target` and `arg` naming a test value in the execution’s `values` object. Selection uses option value. |
| `scroll`                                   | `arg` is the vertical pixel offset as a string.                                                         |
| `assertText`                               | `arg` is exact visible text.                                                                            |
| `assertState`                              | `target` and `arg` of visible, hidden, enabled, disabled, checked or unchecked.                         |
| `screenshot`, `stop`                       | No other fields required.                                                                               |

A workflow has at most 24 steps plus opening its starting page. A step’s `timeoutMs` defaults to 4,000 and accepts 500–10,000. This bounds individual Playwright waits. The overall execution limit is 45 seconds, with a request budget of 120 and spacing of at least 65 ms. There is one attempt per action, with no automatic retries. Two jobs may run on the local service, at most one per site.

A target can supply `testId`, `role` plus `name`, `id`, `text`, or `selector` in decreasing priority. A missing or ambiguous strongest candidate halts execution. Positional CSS is insufficient for activating an element. Replace unstable candidates in the editor. Recorded route changes after clicks become URL waits. Consecutive scroll events collapse to their final offset. Unsupported events, unchecked input state, and submit events are omitted. Review and add explicit assertions before relying on a run.

### Execution boundaries

- Only exact registered HTTP(S) origins on `localhost` or `127.0.0.1` with explicit ports of at least 1024 can be enabled. The dashboard port is excluded. The allowlist is fixed at process startup. This is a local single-operator development tool. Do not share it between untrusted operators.
- The browser uses a fresh temporary context. Request routing restricts methods, origins, paths and frames. Redirects, service workers, WebSockets, downloads, query strings, fragments and paths excluded in privacy settings are unsupported. A restrictive page policy can change site behaviour. Tests may differ from a real visit.
- Controls with sensitive or irreversible labels, form submission or protected selectors are refused. Fill is limited to ordinary text/search fields and textareas. These checks cannot infer a site’s business logic. Even GET requests can have side effects. Use only intentionally disposable sites, isolated from credentials and live services.
- Reports include status counts and browser issue categories. Request bodies, response bodies, page console text and raw browser exception details are excluded. Screenshots attempt to cover form controls, private regions, configured selectors, embedded content and submitted fixture text. Visible images and rendered page content can still contain sensitive data. Use synthetic content exclusively.
- Closing the dashboard does not stop a job. Use **Stop**, or return to the report via **Run history**. An interrupted process marks previously running jobs stopped at the next launch. Site retention removes old runs and their screenshots. Removing a source session also removes workflows and reports linked to it.
- A passing rerun verifies only its configured steps and conditions. If an issue does not reappear, record that it was not reproduced under those conditions.

### Validation

`npm test` covers conversion, input sanitisation, allowlisting, approval, ambiguity, version checks, storage isolation, retention and the React editor flow. The editor test uses an isolated HTTP stub. Control checks use DOM fixtures. A simulated launch failure checks report redaction and skipped steps without starting a browser.

For the independent Playwright run on a host that permits launching browsers, run

```sh
RUN_BROWSER_TESTS=1 node --import tsx --test packages/automation/automation.test.ts
```

The opt-in integration test starts a disposable fixture on an ephemeral loopback port. It covers successful steps, screenshots, method restrictions, protected fields, ambiguous and destructive controls, correction and rerun, cancellation and a two-page check. The default engine is Chromium. To exercise a second installed Playwright runtime set `AUTOMATION_BROWSER=firefox` or `AUTOMATION_BROWSER=webkit`. If launch fails, check the Playwright browser installation and permission to start local browser processes.
