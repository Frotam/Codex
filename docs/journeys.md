# Journeys and funnels

Open **Behaviour → Journeys & funnels** and choose a time range. The visitor filter limits the diagram, tables and funnel to one anonymous browser profile. A profile can have several tab sessions. Connections never cross session boundaries.

## Trace a path

- Select a focus page or choose a neighbouring route to centre the graph there. The diagram starts at the most visited route. Each side shows up to four frequent neighbours, plus the first or last observed page count. Wider lines represent more traversals. A route can appear on both sides when users return to an earlier page.
- **Common paths** groups exact page sequences. Select a path step to replay its most recent matching session from that timestamp. Repeated routes have a loop indicator. For paths longer than 20 steps, the final control jumps to the first undisplayed step in replay.
- **Transitions** lists all observed edges with distinct sessions, total traversals, share of outgoing transitions, mean time between adjacent page observations and technical errors on the source page before the transition.
- **Pages** lists entry counts, last observed counts, revisits within a session and errors. **Sessions** shows individual sequences and replay controls.

The first and last observed pages depend on the selected range. A session may already have been in progress before the range or may still be active. Missing recordings, excluded paths and the event limit can also shorten a sequence. Leaving a page alone does not establish a problem.

## Configure a funnel

Use **Create funnel**, choose at least two exact paths and press **Save funnel**. Use the path suggestions from observed data or type public paths beginning with a slash. Omit hosts, queries, fragments and personal identifiers. The arrows reorder steps. **Edit funnel** replaces the site's saved sequence. **Remove funnel** clears the configuration and keeps the underlying recordings.

Each session contributes at most once per step. Steps must occur in order, with other pages allowed in between. A repeated step requires a distinct page view. Completion percentages divide the number reaching a step by the number reaching step one. A dash means there is no denominator. “Did not reach the next step” describes this observation window only. The site has one saved funnel, applied retrospectively to available events. The editor draft remains local until explicitly saved.

The dashboard rebuilds the model from the current summary on refresh, ordered by client time and sequence. Duplicate deliveries of the same site event ID count once. Independent revisits retain distinct IDs. The same projection is available at the [site-scoped journeys endpoint](api.md#analytics-and-investigations).

Run `node --import tsx --test packages/analytics/journeys.test.ts` for ordering, duplicate delivery, loops, per-session boundaries, timing, relative frequency and funnel tests.
