# Web app: every state of every screen

What each screen shows in each state. Use it as the checklist when changing a screen:
a state that is not here is not designed. docs/ui-spec.md "States, accessibility and
responsiveness" sets the rules (empty = one line plus one action; loading = skeleton;
error = inline in the panel that failed, with the reason and a retry).

Status: **done** (built and seen in the browser), **built** (in code, not yet seen),
**gap** (not handled yet).

## Every screen

| State | What shows | Status |
| --- | --- | --- |
| Signed out, on an /app page | Sent to sign-in | done |
| Signed in, on sign-in | Sent to Runs | done |
| Key revoked or expired while using the app | Signed out at once; sign-in says the key stopped working | built |
| Network down | Inline error with Retry in each panel | built |
| Reply in an unexpected shape | Inline "the web app and API versions differ" with Retry | done |
| Unknown address | "Page not found" in the shell | built |
| Feed delayed (live runs) | Yellow "Feed delayed 42 s" badge in the top bar | gap (no live runs in the app yet) |
| Side panels hidden (Shift+\\) | Canvas full width | built |
| Narrow screen (375 px) | Nav becomes a scrolling row; inspector drops below the canvas; replay toolbar wraps; no page scrolls sideways (wide tables scroll inside their card) | done |

## Home

| State | What shows | Status |
| --- | --- | --- |
| Signed out | "Sign in"; calls to action go to sign-in | done |
| Signed in | "Open the app"; calls to action go into the app | built |

## Sign in

| State | What shows | Status |
| --- | --- | --- |
| No wallet in the browser | Wallet button disabled, one line saying to install Phantom or use a key | done |
| Wallet: waiting, refused by the person, challenge failed | Spinner on the button; the reason under it | built |
| Key: empty | Sign-in button disabled | done |
| Key: not a Cognis key / not accepted / revoked | Reason and fix under the field, field marked invalid | built |
| Dev key (local hosts only): off on this server | "Development keys are off on this server." | built |
| Dev key: success | Straight to Runs | done |

## Runs

| State | What shows | Status |
| --- | --- | --- |
| Loading | Skeleton rows | built |
| Failed | Inline error with Retry | built |
| No runs | "No runs yet." and how to start one | done |
| Some runs | Table, newest first | done |
| A run still running | "running" badge; the list refreshes every 3 s until none is running | built |
| Compare: 0–1 ticked | Compare disabled, with a line saying how many to tick | done |
| Compare: 2–4 ticked | "Compare N runs" | built |
| Compare: 4 ticked | Other boxes disabled, tooltip says why | built |
| Start form: options loading / failed | Skeleton fields / inline error with Retry | built |
| Start form: no strategies | One line pointing to Connect an agent | done |
| Start form: no finished tape | One line saying a run needs a recorded tape | built |
| Start form: starting | Spinner on Start run | done |
| Start form: refused (quota, bad input) | Reason and fix under the form | built |

## Run view

| State | What shows | Status |
| --- | --- | --- |
| Loading | Skeleton canvas and inspector | done |
| Not found / failed to load | Inline error with Retry | built |
| Running | "This run is still running."; refreshes every 3 s and shows the report when done | built |
| Live, no tick yet | "Waiting for the next recorded tick.", the Live bar with its first tick and Stop run | done |
| Live, ticks so far | Live bar (ticks from–through, updates every 3 s), equity and inspector from the report so far; prices and the timeline wait for the end | done |
| Live, Stop run failed | The error next to the button | built |
| Failed / archived | The status and its error text | built |
| Done, prices loading or failed | Skeleton / inline error per panel | built |
| Done, no shocks | No bands; "next shock" disabled | done |
| Done, with shocks | Bands per pool, legend, shock reactions | done |
| Replay: paused / playing / at the end | Play or Pause; stops at the last tick | built |
| No devnet proof yet | Proof section says so | built |

## Compare

| State | What shows | Status |
| --- | --- | --- |
| Fewer than two runs in the address | One line and a link to Runs | built |
| Loading / one run failed | Skeleton / that error with Retry | built |
| A run without a report | Its cells show "—" | built |
| Runs on different tapes | Warning line | built |
| No shocks in any run | "No shocks in these runs." | built |
| Adding or removing runs here | Only from Runs | gap (spec: add / remove in the toolbar) |

## Pools & tapes, Scenarios, Strategies

| State | What shows | Status |
| --- | --- | --- |
| Loading / failed / empty | Skeleton / inline error with Retry / one line | built |
| Pool with a stale feed | "stale m:ss" badge | built |
| Tape recording vs done | Badge | built |
| No saved scenarios | "None saved yet." | built |
| Scenario just saved | Green line with its id and a link to start a run | done |
| Strategy picked | Its rules in plain sentences, with a JSON toggle | done |
| Strategy loading or failed | In the inspector | built |

## Scenario builder

| State | What shows | Status |
| --- | --- | --- |
| Tapes loading / failed | Skeleton / inline error with Retry | built |
| No finished tape | "No recorded tape yet." and how to get one | built |
| Empty | One lane per pool; "None yet. Click a lane to add the chosen shock."; Save disabled with the reasons listed | done |
| Shock placed / selected | Chip in its colour, with icon and name; the inspector shows its settings | done |
| Dragging, resizing, arrow keys | Chip follows; one undo step per drag | done |
| A setting out of range | Field marked invalid with the reason under it; listed under "Before saving"; Save disabled | done |
| Undo / redo | Toolbar buttons and Ctrl+Z / Ctrl+Shift+Z; disabled when there is nothing to undo | done |
| Saving / refused by the server | Spinner on Save / the server's reason and fix under "Before saving" | built (refusal not seen: local checks match the server's) |
| Saved | Back to Scenarios with the saved line; it is offered when starting a run | done |
| Tape changed with shocks placed | Tape picker disabled, with a line saying to remove the shocks first | done |
| Narrow screen | Lanes scroll inside their card; toolbar wraps; inspector below | done |

## Connect an agent

| State | What shows | Status |
| --- | --- | --- |
| Picking a client | Tabs (arrow keys move between them); one config at a time | done |
| No key made yet | Config shows YOUR_API_KEY and a line saying it fills in once a key is made | done |
| Making a key: busy / failed | Spinner / reason | built |
| Key made | Shown once, with Copy; configs fill it in | built |
| Copied | "Copied" on the button and announced | built |
| Copy refused by the browser | "Copy was blocked. Select the text and press Ctrl+C." | built |
| Revoke: confirm / busy / failed / done | Confirm dialog / spinner / reason / "Revoked key_…" | built |
| Existing keys listed | Not shown (no list endpoint) | gap |
