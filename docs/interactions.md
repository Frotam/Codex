# Interaction findings

Open **Behaviour → Interactions** and choose a website and date range. The page reports the number of rule matches and distinct sessions in the selected results. The pattern counts follow the page filter. A single interaction can match multiple rules. Expand a row for evidence, limitations, links to supporting moments, and an element fingerprint when the event includes one. The play control jumps directly to the detected event.

Choose **Detection rules** to enable, disable or adjust each rule for this site. Saving recalculates the current view and changes future views of historical data. Restore defaults resets the editor. Save to persist those values. The controls write numeric values to `site.settings.rules` through the authenticated website settings endpoint, preserving other settings. The rule ID is an enabled flag, where 0 disables the rule and 1 enables it. Missing flags default to enabled. Thresholds are integers, with invalid or missing values falling back to the following defaults.

| Rule ID | Default thresholds | Detection |
| --- | --- | --- |
| rage | rageCount 3, rageMs 1200, radius 36 | Consecutive clicks on the same page and viewport within the time window and radius, in document pixels from the first click. |
| repeat | repeatCount 4, repeatMs 10000 | Clicks sharing an element fingerprint on one page visit. Priority goes to the test ID, existing ID, selector, then role and accessible name. |
| dead | quietMs 1500 | Click on an element without recognised interactive semantics. A later event must establish time coverage. No other tracked response may occur during the window. Pointer moves, metrics and heartbeats on the same path are treated as passive. |
| navigation | visits 3, visitMs 60000 | Multiple observed page loads or route changes to the same pathname within the window. |
| form | changes 1 | A field changed before navigation, an explicit end event or session expiry, without a later submit on that page. Disconnection alone does not qualify. |
| script | scriptCount 2, scriptMs 30000 | JavaScript errors sharing the normalised message and available top stack location. |
| network | networkCount 2, networkMs 30000 | Failures with the same HTTP status and normalised request path. |
| slow | loadMs 4000 | A measured browser Load duration reached the threshold. Missing values and other metrics are ignored. |

The calculation runs on the authorised event summary for the selected site. Each session is sorted by browser timestamp then sequence number. No observations cross sessions. A match consumes its own group so a burst does not generate overlapping duplicates for the same rule. Thresholds ending in Ms use milliseconds. A time-range boundary, event sampling, delayed events or summary truncation can reduce coverage.

These findings identify moments for review. A fast series of clicks may be intentional. A custom control or DOM-only update may produce no response in the summary. A submit on one form clears pending changes on that page, including changes to a different form. Automatic retries and normal browsing can trigger repeat rules. Open recordings to see what was actually observed before drawing conclusions.

Run `node --import tsx --test packages/analytics/friction.test.ts` for deterministic checks of all eight rules, session isolation, thresholds and counterexamples.
