# Project wishlist

These are the things I'd love help with. A few take ten minutes to test. Others could be entire projects on their own. This is a wishlist, with no promised integrations or release dates.

[Connections](#connections-i-need-help-testing) · [Quick tests](#quick-tests) · [First fixes](#first-fixes) · [Bigger projects](#bigger-projects) · [Pitch your own](#pitch-your-own)

## Connections I need help testing

I’ve spent the most time testing on macOS. If you already use one of these services, I’d love to know if you can get from **Setup** to a useful result on your computer. Please don’t buy a plan or use up your quota just to test this.

| Connection | What to try | What I’d like to know |
| --- | --- | --- |
| OpenCode CLI 1.x | Pick a model in Intel Search, ask one short question about a public source and reopen the app. | Which CLI version, provider and model did you use? Did it answer and remember your selection? If you hit a limit, did it explain what to do? |
| X API | Connect your account, then look up a public post you can already see on X. | Did sign in return you to the app? Could you tell the difference between no matches and a billing or access issue? |
| YouTube Data API v3 | Search for a known public video in Watch and open it. | Did the title and channel match? If playback failed, did the app explain whether the problem was search quota or embedding? |
| Paid or metered APIs | Try one feature you already use, like a Google Maps layer, a Finnhub quote or a Lens search with Cloud Vision. | Did the result match the provider? If your plan excluded it, what did the app show? |

[Setup instructions](../../INSTALL/AGENTS.md) · [Report a problem](https://github.com/ac595302-ctrl/gods-eye/issues/new?template=bug.md) · [Share a successful test](https://github.com/ac595302-ctrl/gods-eye/issues/new)

Include the app version, operating system, processor, install method and what happened. Keep API keys, account details, login URLs, private searches and raw logs out of public issues.

## Quick tests

| Try this | Tell me |
| --- | --- |
| Install the [desktop release](../../README.md#preview) on Windows or Linux. | Did the Launcher open, did the workspace load and were your settings still there after a restart? Which installer did you use? |
| Start from a fresh checkout on Windows, macOS or Linux. | Which step made you stop? Include OS, processor, time to Launcher and whether a second start kept your settings. |
| Open a situation, pin an article and browse nearby stories using the keyboard. | Where did focus go? Could you get back to the same article without closing a panel? |
| Try the [sample investigation](OVERVIEW.md) with no accounts connected. | What did you expect to happen next? Which control was hard to find? |

## First fixes

- **Two people, one surname.** Add a [name matching test](../../tests/newsActorSurname.test.ts) where two people work at the same organization. Full names should resolve separately. A surname alone should stay unresolved when either person could fit.
- **One report, ten headlines.** Build a fixture with a wire story, several republications and one independently reported update. Show which claims have a second source and which repeat the original.
- **A less painful first install.** Pick a single missing prerequisite, surface it before the build starts and give the user a recovery step. Verify it in the [installer checks](../../INSTALL/test-install.mjs) and on a clean desktop.

## Bigger projects

### Agents that can finish a task

I'd like to hand an agent a set of sources, have it compare what changed overnight and come back to a draft with citations I can inspect. I'm interested in Grokbot, Muse, Duet, Dot and other tools people already use.

Start with **one** provider. Document what its supported interface actually allows, what leaves the device and what it costs. Demonstrate a read-only task with explicit source selection, cancellation and a useful failure message. Ask before taking an external action. If there's no supported API, show what a user-controlled handoff could do. Start at the [research gateway](../../src/features/ask-ai/server/research/).

### News I already pay for

I'd love to connect a subscription I already have. Start with one publisher that permits an integration through a licensed feed, API or authorized export. Show the headline, publisher, timestamp and a link back to the original. Respect the provider's rules for storage, search, model use and redistribution. Include a test for expired access. Use fictional articles in the pull request.

### A database that stays fast as the library grows

Can you open the same record from Unified Files and Neural Map without reading the same material twice? Start with the [read service](../../src/platform/memory/server/worldMemoryReadService.ts) and [performance tests](../../tests/worldMemoryReadPathPerf.test.ts). Measure cold and repeat opens on the same machine at two library sizes. Include peak memory, disk growth and query timings. Check that a correction, deletion or permission change invalidates stale results.

### A demo you can run offline

Package a small sample investigation in a separate, disposable profile. Let a new user open a source, follow a relationship and see an update on the map without entering a key. Label simulated data throughout. One action should remove the demo without touching anyone's library.

### A timeline of corrections

When an article changes, show which sentence changed, when the app saw each version and which saved notes relied on the old one. Start with two revisions of one story. Keep the earlier wording available where permitted and make it clear when only an excerpt was retained.

### Bring your own local model

I'd like to unplug the network, open a saved investigation and ask a model on my own hardware to compare two sources. Let me choose a local runtime, model and memory limit, see the model size before downloading it, and unload it when I'm done. Start with one supported runtime and an answer that points back to exact saved passages.

A real offline mode should also pause feed refreshes, remote images, external tools and cloud fallback. If the model can't run, say why. Test with networking blocked, measure peak memory, startup time and power use, and verify that the same notes are readable without any model.

### Work with the network I already use

I'd like a way to respect an existing VPN or proxy and show which connections each feature needs. Try a lost connection during a refresh. An optional strict mode should stop rather than silently taking another route. Keep local services on loopback and make it easy to see which requests were blocked.

### Take the work into other tools

- **Modeling.** Export a table with units, time zones, missing values, source IDs and revision dates to a notebook or modeling package. Round-trip one result and let me trace a point on its chart to the original row.
- **Video editing.** Send selected passages, markers and source timecodes to an editor through a format like OpenTimelineIO. Keep frame rates and offsets intact. Try reopening the project with one clip offline. Only include media the user can export.

## Pitch your own

[Check existing issues](https://github.com/ac595302-ctrl/gods-eye/issues) or [propose an idea](https://github.com/ac595302-ctrl/gods-eye/issues/new?template=request.md). Tell me what you're trying to get done, what you use today and what would convince you to switch. If you're offering to build it, pick one small result we could test together.

[Contributing](../../CONTRIBUTING.md) · [Architecture](ARCHITECTURE.md) · [Vision](VISION.md) · [Private security reports](../../SECURITY.md)
