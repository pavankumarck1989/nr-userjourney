# User Journey (New Relic Nerdpack)

Version 1.0.4

A New Relic One app that turns browser telemetry into a **screen-by-screen journey** for a user session or a whole case, and points out what looks wrong: slow screens, errors, failed requests, users going round in circles.

It is built only from data that is already in your New Relic account. It does not change your application and does not record pixels, so it complements New Relic's native Session Replay rather than replacing it.

## Contents
[What you get](#what-you-get) · [Requirements](#requirements) · [Who can use it](#who-can-use-it) · [Data it needs](#data-it-needs) · [Installation](#installation) · [Configuration](#configuration) · [How to use it](#how-to-use-it) · [How findings are decided](#how-findings-are-decided) · [Security and privacy](#security-and-privacy) · [Known limitations](#known-limitations) · [Troubleshooting](#troubleshooting) · [Project layout](#project-layout) · [License](#license)

## What you get

| Where | What it shows |
|---|---|
| **Overview** | Choose an account (only when more than one is configured, for example production and non-production) and then an application, then see a case billboard (cases created, cases signed, median time to sign, cases with real errors; a case counts as created when the application moves on from the new-case screen and gets its real case ID, so cases that were only opened are not counted. Cases created also says how many of the new cases were signed in the period, and Cases signed counts every signature in the period and splits it into signed from cases created in the period and signed from earlier cases), session headline numbers, charts (sessions over time, real vs masked errors) and two ranked lists (top real errors, slowest screens; click a row to list only the sessions that hit it). The session table is one row per session: user, user type, **active time** (the time the user was actually working, with the total and the idle time underneath), start time, device, browser and system as icons, and a **Case** column that lists each case the session worked on with whether it was signed, where the user was last seen, and its dead clicks, rage clicks, errors, failed requests and slow screens. Filter the list by user type, user id, case id, minimum duration, or "only sessions with errors". Everything follows the New Relic time picker. The User ID column stays in place while the rest scrolls sideways. |
| **Session page: top** | Who, when and which case, then **What stands out**: a short ranked list of things worth a look. Click one and the player pauses, goes to that moment and opens the exact error, click or request in the detail panel. **Copy summary** puts the findings and a link on the clipboard for a ticket or chat. |
| **Session timeline** | The whole session on a few lines, one row each for errors (with failed requests), slow screens, bad clicks and idle time. Click a mark to open that event; click a row to go to that time. A long idle stretch (a tab left open overnight) is shortened so the activity stays readable, and its length and the time activity resumed are labelled. |
| **Case filter** | When a session worked on more than one case (an agent often opens several in a row), a table under the header lists them with their status (Signed or Not signed, and where the user was last seen), event counts, time ranges and problems. Select one or more and the whole page reloads for those cases: the journey, player, findings, header numbers and the User actions, Errors, AJAX and Screens tabs. Nothing selected means the whole session. The Case view tab has its own case buttons that drive the same selection. The Logs tab is not tagged by case, so it always covers the whole session. A case is listed once even when its first events were logged under a temporary ID, which is folded into the real case. |
| **Player** | Step through the session one screen at a time (play, speed, scrubber). Each step shows its load time and its AJAX calls, errors, user actions and logs. |
| **Journey path** | The same session drawn four ways. **Lanes** is best for long sessions: the screen names and step numbers stay in view while you scroll. **Trace** is a timeline where every row says what happened (duration, load time, errors, AJAX calls, problem clicks). **Map** and **Steps** suit short sessions. |
| **Bottom tabs** | User actions, Errors, AJAX requests, Logs, Screens and **Case view**. Clicking a row opens it in the detail panel. |
| **Detail panel** | Everything about one event (an AJAX call, error, user action or log). **Previous / Next** walk the list the event came from and show where you are (for example "3 / 12"). The open event is highlighted in every list that shows it, and stepping moves the player to it without scrolling the page away from where you are. |
| **Case view tab** | The whole *case* (every session that shares the case) over the selected time range. A headline (how long, how many sessions and people, where it was last seen), **What stands out** (slow screens, failed requests, and a case that kept switching between the same two screens at the end), a **timeline** with one coloured row per session (a dot per screen reached, numbered breaks for quiet stretches of 10 minutes or more; click a dot in your own session to move the player, or any other row to open that session), a screen-by-screen table compared with each screen's normal range (sortable, filterable to slower-than-normal), the slowest loads, requests by module, the sessions in the case and every raw navigation event. When screen logs are missing or untimed, a **Screen timing is incomplete** finding says so, so "nothing unusual" is not mistaken for a clean bill of health. A scope switch chooses between the whole case and only the session you are viewing; a session opened from the case's session table starts on that session alone. |

## Requirements

**In New Relic**
- The account(s) that hold your browser data, set in `src/lib/config.js` (see [Configuration](#configuration)), with the data listed under [Data it needs](#data-it-needs).
- A New Relic **user** (see [Who can use it](#who-can-use-it)) and a **user API key** for that user. The key is only used by the `nr1` command line tool on your computer; the app itself contains no keys.

**On the computer you install from**
- **Git**, to get the code.
- **Node.js** (a current LTS version) with **npm**.
- The **New Relic CLI (`nr1`)**. This project was built and tested with `nr1` 3.1.5.

> New to Nerdpacks? See [Build your own New Relic app](https://docs.newrelic.com/docs/new-relic-solutions/build-nr-ui/build-nr-app/) in the New Relic documentation to learn more about Nerdpacks and building apps on New Relic, including how to install the `nr1` CLI.

## Who can use it

This is a summary for **core users and full platform users**. For other user types, see New Relic's documentation on user types and Nerdpack permissions, or ask your New Relic administrator.

| What you want to do | What you need |
|---|---|
| **Open and use the app** once it has been deployed | A core or full platform user with access to the account's data, in an account that has been **subscribed** to the app. No extra privilege is needed. Each person only sees the data their own access allows. |
| **Try it locally** (`nr1 nerdpack:serve`) | A core or full platform user. You can create and serve Nerdpacks locally without any extra privilege. |
| **Publish, tag (deploy) or subscribe** to the app | The Nerdpacks **"modify"** capability. If you do not have it, an administrator must grant it to you (for example through a role that includes it). Without it you can only serve locally and use Nerdpacks your accounts are already subscribed to. |

## Data it needs

The app only reads data. These need to be present in each account listed in `src/lib/config.js`.

- **Browser agent events with a `session` attribute:** `PageView`, `BrowserInteraction`, `AjaxRequest`, `JavaScriptError`, `UserAction`.
- **`PageAction` events named `navigationLog`**, sent by the application on every screen change, with at least `currentScreen`, `currentTab`, `currentTabModuleName`, `moduleName`, `upxJourney`, `navigationTrigger` and `timeToLoadScreen`. The Case view tab also uses `previousScreen`, `navigationId`, `timingValid` and `transitionDurationMs`.
- **Applications without `navigationLog`** are supported, with less detail. The session's steps are then built, in order of preference, from `upxScreenArrival` events (named from `currentScreen`, with no load time), then the browser agent's page loads and route changes, then page views (both named from the page URL). In the Case view tab, a `upxScreenArrival` with no matching `navigationLog` (the app skipped it, usually `missingDestinationMetadata`) is shown as a screen visit without a load time. If there is nothing at all, the whole session is shown as one step. Errors, AJAX calls, user actions and logs are listed either way. The Overview's "Slowest screens" chart shows the slowest pages instead, and the "normal load time" comparison and the Case view tab need `navigationLog`.
- **Case attributes:** `caseId` (shown on the Overview and used to filter) and `caseGUID` (used to group a case's sessions in the Case view tab) on the events of a session.
- **Click flags:** `UserAction` events with `rageClick`, `deadClick` and `errorClick`, plus the element ids, drive the click highlighting.
- **Optional newer events** (used when present; otherwise the Case view tab says they are missing): `upxScreenArrival`, `screenViewCompleted`, `upxBrowserRoute*`, `upxBrowserRequestCompleted` and the DocuSign events.
- **Logs tab:** `Log` events for the application that carry the session's `session` attribute, or a `ptid` equal to one of the session's trace ids (plus `entity.guid` / `entity.guids`).
- **Optional:** the `UPX_Module_Name_Lookup` lookup table, for readable module names. Without it the tab uses the names in the events.

## Installation

Follow these steps in order. Steps 1 to 6 get you a working local copy; the next section deploys it for everyone in your account.

1. **Get the code**
   ```bash
   git clone <repository-url>
   cd <repository-folder>
   ```
2. **Install the `nr1` CLI** by following New Relic's instructions (see the note under [Requirements](#requirements)). Check it works with `nr1 --version`.
3. **Install the dependencies** (React and a few small libraries, pinned in `package.json`):
   ```bash
   npm install
   ```
4. **Log the CLI in to New Relic.** Create a *user* API key in New Relic (your profile menu, then **API keys**), then:
   ```bash
   nr1 profiles:add -n <profile-name> -r <US|EU> -k <your-user-api-key>
   nr1 profiles:list     # confirms the profile was saved
   ```
   Use `US` or `EU` to match where your New Relic account is hosted. The key is stored in your computer's keychain, not in this project.
5. **Point the app at your data.** Open `src/lib/config.js` and set `ACCOUNTS` (**required**; the app shows a message until at least one account id is set) and, if needed, `APP_NAME_FILTER`. See [Configuration](#configuration).
6. **Run it locally**
   ```bash
   nr1 nerdpack:serve
   ```
   Then open https://one.newrelic.com/?nerdpacks=local and choose **Apps → User Journey**. Leave the command running while you test; stop it with Ctrl+C.

**Check it works**
- The Overview lists your browser application (widen the time picker if it is empty).
- Picking the application shows charts and a session list.
- Opening a session shows **What stands out**, the player, and the journey path.
- The **Case view** tab shows the case summary (it needs `caseGUID` on the events).

### Deploy it to your account
Do this once you are happy with the local copy. It needs the Nerdpacks **"modify"** capability (see [Who can use it](#who-can-use-it)).

```bash
nr1 nerdpack:uuid -g -f           # give the app an id owned by your account (once, in this folder)
nr1 nerdpack:publish              # build and publish this version
nr1 nerdpack:deploy -t STABLE     # tag the published version as STABLE
nr1 nerdpack:subscribe -c STABLE  # make it available in your account
nr1 nerdpack:info                 # shows the published versions and tags
```

Then open **Apps → User Journey** in New Relic, without `?nerdpacks=local`. Anyone with access to the data in a subscribed account can use it.

**To release an update**, increase `version` in `package.json`, then run `nr1 nerdpack:publish` and `nr1 nerdpack:deploy -t STABLE` again.

**To remove it**
```bash
nr1 nerdpack:unsubscribe          # stop offering it in the account
nr1 nerdpack:undeploy -t STABLE   # remove the STABLE tag
```

## Configuration

Everything you normally change is in `src/lib/config.js`:

| Setting | Meaning |
|---|---|
| `ACCOUNTS` | **Required.** A list of `{ id, name }`: the New Relic account(s) that hold your browser data. Every query runs in the account chosen on the landing page. `name` is only a label. |
| `APP_NAME_FILTER` | Only browser apps whose name contains this text are offered (not case-sensitive). The default is `Unqork`; set it to `''` to list every browser app. |
| `ACTIVE_WINDOW_MS` | How recent a session's last event must be to count as "active". |

**One account or several.** With one account there is no account picker. With more than one, the landing page asks for an account first and then lists that account's applications; inside an application an **Account** dropdown lets you switch. For example, production and non-production:

```js
export const ACCOUNTS = [
  { id: 1234567, name: 'Production' },
  { id: 7654321, name: 'Non-production' },
];
```

The signed-in user needs access to **each** account listed. Each application belongs to one account, and session links remember it, so a link always opens in the right account.

## How to use it

1. From the **Overview**, open a session (or filter by case id first).
2. Read **What stands out** at the top. Click a finding to open the exact event it is about.
3. Use **Previous / Next** in the detail panel to walk through similar events, for example every rage click. The player follows, and the event is highlighted in the step card and in the bottom tab.
4. Check the step's **Logs** or **AJAX** tab, or the bottom tabs for the whole session, for evidence.
5. Use **Case view → Summary** to see whether other sessions of the same case were slow or failed.
6. Press **Copy summary** and paste it into the ticket, so support and engineering start from the same facts.

Everything clickable can also be used from the keyboard (Tab to move, Enter or Space to open).

## How findings are decided

- **Slow screen:** its load time is above that screen's own **95th percentile over the last 7 days** and at least 2 seconds. Screens differ a lot (one may normally take 0.3 s, another 5 s), so a single fixed threshold would flag normal screens. A screen with fewer than 10 recent samples has no "normal" range and is not flagged.
- **Stuck or retrying:** a screen **opened 5 or more times from another screen** in one session. Moving between the tabs of one screen does not count.
- **Idle:** a stretch of **more than 5 minutes** between one screen change and the next (the session start counts as the first). **Active time** is the session's length less its idle stretches. On the Overview it is worked out for the newest 400 sessions listed, in small batches after the table appears.
- **Case status:** a case is **Signed** if a `signatureCompleted` event exists for it in any session in the last 8 days (the length of time data is kept), not only in the session on the row. A temporary `TEMPID…` case that comes directly before a real case (within 5 minutes) is treated as the start of that case.
- **User type** comes from the `userRole` on the session's events. A session with none borrows the same user's type from another session in the list, or from their events over the last 8 days; those are shown with an asterisk.
- **Also reported:** real JavaScript errors, failed AJAX calls (status 400 and above, or no status), dead clicks (rated High), rage clicks, clicks that led to an error, and failed requests to a module or DocuSign errors when the newer events exist.
- **Problem clicks are colour-coded everywhere** (badges, table rows, the player scrubber, the journey views): **rage clicks purple** (repeated clicks, usually something not responding), **dead clicks grey-blue** (clicks that did nothing), **error clicks orange** (a click followed by a JavaScript error). Real JavaScript errors stay red.
- **Masked errors** (the browser's cross-origin `Script error.`) are counted separately and shown only as a note, because they carry no detail to diagnose.
- The journey views (Map, Lanes, Steps, Trace) colour load times on a simple scale (green under 2 s, amber under 5 s, red from 5 s) for orientation only; the findings use the per-screen comparison above.
- The case billboard counts real cases only (temporary `TEMPID…` cases are left out). A case is completed once it has a `signatureCompleted` event; "median time to sign" is the elapsed time from the case's first event to that signature, including idle time between sessions. It follows the time picker and the user type / user id filters.
- "Active now" on the Overview means the session's last event was within the last 5 minutes.

## Security and privacy

- **No secrets and no external calls.** The app contains no API keys and makes no requests outside New Relic. Queries go through New Relic's own NerdGraph with the signed-in user's permissions, so people only see data their account access already allows.
- **Query safety.** Every value that comes from a link or a text box is escaped before it is placed in a query. The session page also rejects links whose session id, entity GUID, app name, account or timestamps do not look valid (the account must be one of the configured ones). Nothing is injected as HTML; all data is shown as text.
- **Browser storage.** The only things stored are the last account and the last application you picked in each account (`localStorage`, keys `uj.account` and `uj.app.<account id>`).
- **Text from your application.** Log messages, error messages, stack traces and page URLs come from your own application and are shown exactly as recorded, as plain text. If your application writes sensitive values into logs or error messages, they will be visible here to anyone who can read those logs in New Relic, just as they are in New Relic itself.
- **Personal data.** The pages show user ids, case ids, city and country, page URLs and log messages that already exist in New Relic. **Copy summary** puts the user id and a link to the page on the clipboard, so treat what is pasted into tickets as you would the underlying data.
- **Dependencies** are the versions pinned by the New Relic Nerdpack template (React 17.0.2, prop-types 15.7.2). Run `npm audit` before rollout and follow your normal dependency policy.

## Known limitations

- It reconstructs the journey from events; it is not a pixel-perfect replay.
- Applications that send no screen names get steps from page loads and route changes, so a single-page app that never changes route shows few steps.
- Most JavaScript errors in the data we inspected were the browser's masked `Script error.` (cross-origin scripts). They cannot be diagnosed from the browser data; adding `crossorigin="anonymous"` to the third-party script tags fixes that at the source.
- In the data we inspected, AJAX calls had no usable duration, so slow API calls can only be seen when the newer request events are sent.
- The first event of a session often has no `caseGUID`, so a query by case does not return it.
- Before a case number exists, the application logs events under a temporary `TEMPID…` case id (and early events can carry the `caseGUID` with no `caseId` yet). Nothing in the telemetry links a temporary id to the case that follows it, so each temporary id is its own entry in the case filter.
- The **Logs tab** shows logs in the session's own time window that carry the session id *or share one of its trace ids*. A trace id identifies a request, not a person, so logs related by trace can belong to other sessions; counts can therefore be higher than the logs that carry the session id alone.
- In the Case view, a screen reached with no previous screen (a new session, a reload or a return to the case) counts as a screen load when its timing is valid, so its numbers can be slightly higher than the raw event list, whose "Valid screen transitions only" box follows the stricter rule.
- The Case view tab uses the New Relic **time picker**. A session outside the selected range is only partly shown (a banner says so).
- New Relic returns at most about 2,000 raw events per query. The session page and the Case view tab show a banner when that limit is reached, because the newest events may then be missing. The Overview's session list is one grouped query (about 5,000 rows at most) and shows a banner when it reaches that limit.

## Troubleshooting

| Symptom | Likely cause |
|---|---|
| "No New Relic account is configured" | Every `id` in `ACCOUNTS` (`src/lib/config.js`) is still `0`. Set it to your account id. |
| No applications listed | No browser app matching `APP_NAME_FILTER` has data in the selected time range. Widen the time picker, or change the filter. |
| The Case view tab says there are no events | The session has no `caseGUID`, the time picker does not cover it, or the application does not send `navigationLog` events. |
| A query of your own for a case returns nothing | Check the entity GUID (it identifies one app in one account) and any `pageUrl LIKE` filter; test and production usually differ. |
| "Could not load" with an access error | The signed-in user cannot read the account chosen on the landing page. Try the other account, or ask for access. |
| A session link says the account "is not set up in this app" | The link was made for an account that is not in `ACCOUNTS`. Add it, or open the session from the landing page. |
| `nerdpack:publish`, `deploy` or `subscribe` is refused | Your user lacks the Nerdpacks "modify" capability. Ask an administrator to grant it. |
| The app is not under **Apps** | It is not running locally (`nr1 nerdpack:serve` with `?nerdpacks=local`) or the account is not subscribed to it yet. |
| `nr1` cannot log in | Check `nr1 profiles:list`; the key must be a *user* API key and the region (`US` or `EU`) must match your account. |
| A screen shows "no baseline" | Fewer than 10 recent loads of that screen, so there is nothing to compare with. |
| The Logs tab shows a very large count | It includes logs that share the session's trace ids (see Known limitations). |

## Project layout

```
nerdlets/home/            Overview page
nerdlets/session-detail/  Session page (player, journey path, tabs)
launchers/launcher/       Launcher tile and icon
src/lib/                  Queries (queries, sessionQueries, logQueries, caseQueries), journey
                          building (journey), findings and case numbers (caseAnalysis),
                          config, input validation, formatting, and small helpers for
                          the clipboard, keyboard access and scrolling
src/components/           UI components; flow/ holds the four journey-path views
src/lib/summary.js        The Overview's per-case wording (status, last seen, problem counts)
src/lib/brandImages.js    Browser and system logos, embedded so nothing loads from outside
```

## License

Copyright 2026 New Relic, Inc.

Licensed under the Apache License, Version 2.0. See the [LICENSE](LICENSE) file for the full text.
