# Building on God's Eye Preview

[Architecture walkthrough](public/ARCHITECTURE.md) · [Contributing](../CONTRIBUTING.md) · [Install for development](public/DESKTOP_PREVIEW.md) · [Security](../SECURITY.md)

Pick one task a person should be able to finish. For example, a reader sees a revised headline, checks an earlier quote in Unified Files, follows a person into Neural Map and cites the original report. The test ends when someone else can reopen the citation and tell which edition supplied the words.

[Trace a change](#trace-a-change) · [Register a feature](#register-a-feature) · [Evidence and permissions](#evidence-and-permissions) · [Design](#design) · [Performance](#performance) · [Verification](#verification)

## Trace a change

1. Reproduce the problem in a disposable profile with a small, repeatable example. Record the current behavior, intended result and the source that establishes it. Capture the before state for UI work.
2. Follow the action from the control through state, client request, route, provider and storage. Find the code that reads the record back. Include the next handoff, export or follow-up action.
3. Check the [manifest](../src/platform/featureManifest.ts) and search for callers. Include embedded panels, modals, windows, compatibility routes, background jobs, caches and saved layouts. For a shared change, list each producer and consumer, its contract version, the check you ran and any gaps. Explain exclusions.
4. Fix the shared owner. Keep changes small enough to review. Preserve unrelated work, existing profiles and a way to roll back. Keep an incompatible contract disabled until its readers can handle it.

## Register a feature

God's Eye registers features explicitly. A new directory by itself will never add a sidebar entry.

| Step | File or directory | Check |
| --- | --- | --- |
| Build the page | [Features](../src/features/) | Put the default component in `ui/index.tsx`, provider work in `server/` and shared types in `contracts/`. Keep reusable rules in typed, testable modules. |
| Declare identity | [Feature manifest](../src/platform/featureManifest.ts) | Set stable feature and host IDs, supported hosts, status and capabilities. Preserve IDs when changing a label. |
| Register a route | [Runtime registry](../src/platform/featureRuntimeRegistry.ts) | Add a lazy loader to `FEATURE_ROUTE_LOADERS`. A key of `my-feature` opens at `/dashboard/my-feature`. Check direct navigation and reload. |
| Add a navigation entry | [Presentation registry](../src/platform/featurePresentationRegistry.tsx) | Reuse the icon and label in the sidebar, minimized window and restore path. Check collapsed navigation. |
| Support a floating window | [Window IDs](../src/constants/windowAppIds.ts) and [renderer](../src/components/windows/WindowRenderer.tsx) | Register the host, validate launch data and call `openWindow(type, title, data, size)` through [the app store](../src/store/useAppStore.ts). Test reopening a saved window. |
| Add a source or route | [Source owners](../src/platform/featureSourceOwners.ts) and [server composition](../src/server/bootstrap/mountFeatureRoutes.ts) | Reuse the existing service and permission checks. Validate inputs, responses and saved payloads. Exercise a denied request. |

Run `npm run feature:validate` and verify the feature in each host you declared.

## Evidence and permissions

### Keep a single record across views

- Identify the Unified Memory writer, the read adapter and the original before adding storage. Preserve stable IDs, revisions, original text and media references, exact locators, observation and retrieval times, units, uncertainty and review decisions. Use durable references for large files.
- Define what each feature may contribute and retrieve. Carry grants, sensitivity, processing limits and withdrawal rules through both directions. A selection can narrow access. It cannot grant access to a connected account.
- Document the owner, size limit, invalidation, migration and recovery plan for each cache, index or queue. Rebuild projections from retained evidence. Keep the original available independently of a search result or model summary.
- Reopen a saved record in another feature after restart. Test a repeat import, correction, withdrawal and restoration. An accepted request, a queued write and a durable commit are different states. Verify the last one by reading it back.
- Rehearse upgrades on old sample data and rerun the migration. Verify rollback and restore into a separate profile. Check the record IDs, originals, relationships and permissions. State what the backup excludes.

### Keep evidence inspectable

| Area | Example to test |
| --- | --- |
| News and identity | Refresh one article four times. Count one publication and keep its revision history. Test namesakes, accepted aliases, rejected merges and literal text search. Preserve the quoted span for review. |
| Geography | Separate the place mentioned in a report, the event location and the publisher's location. Keep unresolved places unresolved. Check that opening a suggestion leaves the watch and verification decisions to the user. |
| Graphs and investigations | A link may show membership, a citation or a hypothesis. Explain which. Keep counterevidence visible. Recheck source revisions and eligibility before reusing a selection. |
| Markets | Separate the ticker, instrument, exchange listing and issuer. Keep provider identity, currency, time zone, date, units and delay. Show missing values explicitly. Test every enabled filter and report counts for inputs, evaluations, matches and displayed rows. |
| Calculations and experiments | Use independently calculated expected values. Freeze inputs, fees, calendar, execution timing and assumptions. Prevent future data from entering past decisions. Changing a draft must leave earlier results intact. Label estimates, simulations and observed figures separately. |
| Reports | Reopen the export, check units and dates, and follow a citation to the retained revision. Never fill gaps with invented data, unrelated pictures or decorative charts. |

### Keep the user in control

Treat retrieved pages, attachments, messages and tool output as untrusted data. Preserve account boundaries. Never expose credentials in prompts, logs, screenshots or public fixtures.

Reuse the research panel, provider catalog, model and reasoning controls, cancellation and citation handling. Keep the current selection, tools, drafts and conversation scoped to the originating feature. Send only relevant, permitted evidence. Opening a view, inspecting settings or changing a model must not launch paid work. Background processing needs clear opt-in, limits and a working off switch. Verify the no-model path with a mock transport and a call count of zero.

## Design

Start by listing the actions, shortcuts, deep links and return paths on the current screen. Compare the proposed change in context. Keep the primary action visible. Reuse the existing toolbar, sidebar, search, material tokens and icons. Use accent color to communicate focus or selection. Show source names and useful summaries before exposing technical receipts.

- Check Blue and Dark at the actual panel width, including a narrow floating window. Keep headers compact and controls reachable. Let full titles and labels wrap. Avoid ellipses, line clamps and custom scrollbars. Test scrolling to the last action.
- Exercise keyboard and pointer input, focus order, accessible names, reduced motion and recovery after closing a dialog. Preserve the caret and the composer's background on focus.
- Check cards with long headlines and missing pictures. Keep publisher and bias together, align dates and actions, and ensure secondary controls don't open the story. Use relevant source imagery with bounded retries.
- Preserve the graph camera and settled layout on reload. Keep Fit explicit. Check that switching workspaces preserves separate drafts and saved constructs. Show only measured progress and validated geometry. Keep interrupted work visibly incomplete.
- Capture both states, inspect the actual images and refine the result. Repeat the original workflow after the change. Label synthetic data and redact private details.

## Performance

Measure first open and repeat opens separately. Record device, dataset size, filters, sample count and timing spread. Separate provider latency from local work. Watch main-thread stalls, memory, CPU, GPU activity and storage growth across repeated open and close cycles. For interaction work, aim for input feedback within 100 ms and investigate recurring tasks above 50 ms.

Bound requests, concurrent jobs, caches, histories and media. Coalesce duplicate reads, respect throttling and prefer foreground actions. Cancel abandoned work and discard late responses. Release listeners, subscriptions, workers, object URLs and timers when their owner closes. Refresh the same collection without blanking it. On a scope change, retire stale rows and selection immediately. Retry should reach the source and preserve unsent work.

## Verification

Use Node.js 24 and a clean checkout. See [Contributing](../CONTRIBUTING.md#checks-for-code-changes) for the baseline commands. The [browser suite runner](../scripts/runBrowserSuites.mjs) uses several fixture configurations. Run the one that owns the affected test. Keep live accounts and real user data out of fixtures.

| Change | Additional evidence |
| --- | --- |
| UI or navigation | Test first load, refresh, paging, empty, offline, permission denied, interrupted, recovered and reopened states where relevant. Check the actual host with pointer and keyboard. |
| Memory or identity | Run `npm run memory:write-audit` and the [relevant regression tests](public/ARCHITECTURE.md#test-a-change-at-the-boundary-it-affects). Test older payloads and a delayed reply after a newer save. |
| Routes or performance | Run `npm run build`, then `npm run perf:budget` and `npm run perf:closure`. Inspect unexpected changes before touching thresholds. |
| Installer or desktop | Run `node INSTALL/test-install.mjs`. Follow the [desktop guide](public/DESKTOP_PREVIEW.md) to build and launch one copy with an isolated profile and port. Verify the running build, Launcher, changed workflow, restart and quit. |
| Documentation | Preview the rendered page, follow its links and check instructions against the actual commands. |

Read the final diff. Keep changes in coherent commits. Include reproducible steps, test results, relevant before and after evidence, limitations and any migration or rollback instructions in the pull request. Separate fixture results from live provider tests and installed builds. Stop test services and account for any unfinished work. Leave private captures, backups and generated diagnostics outside the repository.
