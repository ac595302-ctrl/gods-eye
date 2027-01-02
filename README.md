[![Install](docs/public/tabs/install.svg)](INSTALL/README.md) [![Install with an agent](docs/public/tabs/agent.svg)](INSTALL/AGENTS.md) [![Docs](docs/public/tabs/docs.svg)](docs/public/README.md) [![Gallery](docs/public/tabs/gallery.svg)](docs/public/GALLERY.md) [![History](docs/public/tabs/history.svg)](docs/public/HISTORY.md) [![Vision](docs/public/tabs/vision.svg)](docs/public/VISION.md) [![About me](docs/public/tabs/about.svg)](docs/public/ABOUT.md) [![Donations](docs/public/tabs/donations.svg)](docs/public/DONATIONS.md)

<a id="preview"></a>
<div align="center">
  <p><img src="docs/public/social-preview.png" width="582" alt="God’s Eye Preview. The world in context."></p>
</div>

<div align="center">

**Download the desktop app**

[<picture><source media="(max-width: 359px), (min-width: 1012px) and (max-width: 1036px)" width="122" srcset="docs/public/downloads/mac.svg"><source media="(min-width: 496px) and (max-width: 692px), (min-width: 770px) and (max-width: 956px)" width="198" srcset="docs/public/downloads/mac.svg"><img alt="Download for Apple silicon Mac" src="docs/public/downloads/mac.svg"></picture>](https://github.com/ac595302-ctrl/gods-eye/releases/download/v0.1.0-preview.9/GodsEye-Preview-0.1.0-preview.9-mac-arm64.dmg) [<picture><source media="(max-width: 359px), (min-width: 1012px) and (max-width: 1036px)" width="122" srcset="docs/public/downloads/windows.svg"><source media="(min-width: 496px) and (max-width: 692px), (min-width: 770px) and (max-width: 956px)" width="198" srcset="docs/public/downloads/windows.svg"><img alt="Download for Windows x64" src="docs/public/downloads/windows.svg"></picture>](https://github.com/ac595302-ctrl/gods-eye/releases/download/v0.1.0-preview.9/GodsEye-Preview-0.1.0-preview.9-win-x64.exe) [<picture><source media="(max-width: 359px), (min-width: 1012px) and (max-width: 1036px)" width="122" srcset="docs/public/downloads/debian.svg"><source media="(min-width: 496px) and (max-width: 692px), (min-width: 770px) and (max-width: 956px)" width="198" srcset="docs/public/downloads/debian.svg"><img alt="Download for Ubuntu or Debian x64" src="docs/public/downloads/debian.svg"></picture>](https://github.com/ac595302-ctrl/gods-eye/releases/download/v0.1.0-preview.9/GodsEye-Preview-0.1.0-preview.9-linux-amd64.deb) [<picture><source media="(max-width: 359px), (min-width: 1012px) and (max-width: 1036px)" width="122" srcset="docs/public/downloads/linux.svg"><source media="(min-width: 496px) and (max-width: 692px), (min-width: 770px) and (max-width: 956px)" width="198" srcset="docs/public/downloads/linux.svg"><img alt="Download for Linux x64 AppImage" src="docs/public/downloads/linux.svg"></picture>](https://github.com/ac595302-ctrl/gods-eye/releases/download/v0.1.0-preview.9/GodsEye-Preview-0.1.0-preview.9-linux-x86_64.AppImage)

[Release notes](https://github.com/ac595302-ctrl/gods-eye/releases/tag/v0.1.0-preview.9) · [SHA256 checksums](https://github.com/ac595302-ctrl/gods-eye/releases/download/v0.1.0-preview.9/SHA256SUMS.txt)

</div>

God’s Eye Preview is an open source desktop app for following breaking news, comparing coverage and connecting the people and places behind a story.

Start in **Global Feed**. Read the wire as reports come in, watch live video or listen to radio. Open **World Map** to see what else is happening nearby. Pick two reports, ask what changed between them and check the original sources. Keep the articles, connections and your own notes together for the next time the story breaks.

[![Global Feed showing reports on diplomacy, heat and spaceflight](docs/public/gallery/edition.jpg)](docs/public/gallery/edition.jpg)

*Global Feed · June 2025. A meeting in The Hague, a US heat wave and the arrival of Axiom Mission 4. I wrote the demo headlines and summaries. [Reporting and photo credits](docs/public/NEWS_CREDITS.md)*

[![Benelux in Night view with the Situations panel open, aircraft over the region and eight reports in the Live Geo Feed](docs/public/gallery/situation.jpg)](docs/public/gallery/situation.jpg)

*World Map · Open a situation to follow the reports and flights around a region.*

<details>
<summary><strong>See Neural Map and Watch</strong></summary>

**Neural Map** · Connect a summit to the people and countries involved.

[![The Hague summit linked to people, countries and source articles](docs/public/gallery/summit.png)](docs/public/gallery/summit.png)

**Watch** · Open a live camera alongside the news.

[![A paused view of Kīlauea erupting](docs/public/gallery/watch.jpg)](docs/public/gallery/watch.jpg)

</details>

[Ask about a region](docs/public/TOUR.md#view-3) · [Compare news coverage](docs/public/TOUR.md#view-6) · [Explore map layers](docs/public/TOUR.md#view-9) · [See what’s in preview](docs/public/OVERVIEW.md#limits)

## Get the desktop app

**[Download for your computer](#preview)** · **[Download source ZIP](https://github.com/ac595302-ctrl/gods-eye/archive/refs/heads/main.zip)** · [Install with an agent](INSTALL/AGENTS.md)

Choose a button above to download the full Electron app. On a Mac with Apple silicon, open the DMG and drag God’s Eye Preview to Applications. On Windows, run the EXE. On Ubuntu or Debian, open the DEB in your software installer. For other Linux desktops, allow the AppImage to run and open it.

**I’ve tested macOS the most.** If you’re on Windows or Linux, I’d love to hear how your first launch goes. I’m also looking for [help testing OpenCode, X, YouTube and paid data sources](docs/public/REQUESTS.md#connections-i-need-help-testing).

**[You can start without an AI account.](docs/public/INSTALLATION.md#your-first-minute)** For AI research, [connect OpenAI Codex CLI or OpenCode CLI 1.x](INSTALL/AGENTS.md#choose-an-ai-engine). You only need one. OpenCode Go requires a paid subscription. Other providers have their own prices, and free models have usage limits.

The Mac app has an ad hoc signature and has not been notarized. The Windows installer is unsigned. Check the [release notes and checksums](https://github.com/ac595302-ctrl/gods-eye/releases/tag/v0.1.0-preview.9) before opening the file.

### Build your own workspace

By default, Global Feed automatically saves the articles you load to Unified Memory. As you read, you build a searchable database of reporting.

**Storage limits** · In **Settings → Memory**, automatic feed saving pauses at 4 GB of workspace data or below 3 GB of free disk space. You can change the database limit, set an age for unread articles and review source sizes by app. During idle time, the oldest eligible unread imports move to the Recycle Bin. They remain recoverable and still take up space. Read articles, saved work and articles from before tracking began stay put. Manual work can exceed the limit.

**Already using Preview 2?** [Download Preview 9](https://github.com/ac595302-ctrl/gods-eye/releases/tag/v0.1.0-preview.9) and install it manually. Preview 2 skips prereleases. Starting with Preview 4, the launcher checks GitHub and offers **Update & restart**. On Debian or Ubuntu, select **Open installer** and confirm in the package manager. If your library is already over the limit, automatic saving pauses. Your existing library stays intact.

If you’d rather pick what goes in, I recommend starting a new session with **Initiate**. Return to the main menu, open **Sessions**, click the sliders beside your session and turn off **Stream Global Feed into Memory**. Choose which other features can save to Memory, then reopen that session. You can still browse Global Feed and save individual stories. Sessions share a library, so your existing records stay put.

<details>
<summary><strong>See where to turn off automatic saving for one session</strong></summary>

[![Session settings for Pacific trade with Global Feed streaming off and other features available to select](docs/public/gallery/session-settings.png)](docs/public/gallery/session-settings.png)

</details>

### Build from source

If there’s no installer for your system, download the source ZIP, extract it and open the **INSTALL** folder. The helpers build and launch the Electron app. The first run needs internet access and may require [platform build tools](INSTALL/README.md#platform-prerequisites).

| System | Inside the extracted folder |
| --- | --- |
| Windows | Double-click `INSTALL\Install-Windows.cmd` |
| macOS | Double-click `INSTALL/Install-macOS.command` |
| Linux | From the project folder, run `bash INSTALL/Install-Linux.sh` in a desktop session |

When the Launcher opens, choose **Launch God's Eye**. You can [try the sample](docs/public/OVERVIEW.md) without an API key. Use **Setup** when you're ready to connect maps, feeds or AI tools.

[Installation help](INSTALL/README.md) · [Desktop builds and signing](docs/public/DESKTOP_PREVIEW.md) · [Known limits](docs/public/OVERVIEW.md#limits)

<details>
<summary><strong>Copy this request into a local coding agent</strong></summary>

> Install God's Eye from https://github.com/ac595302-ctrl/gods-eye on this computer. Read INSTALL/AGENTS.md and INSTALL/README.md first. Start the Electron desktop app, verify the Launcher opens, then walk me through the connections I want. Let me enter credentials and approve any billing.

Your agent needs access to this repository and the computer where you want to run it.
[Read the setup guide](INSTALL/AGENTS.md) for Maps, YouTube, market data, X, Bluesky, Codex, OpenCode and optional plugins.
</details>

## Gallery

I hid some of the coolest stuff behind those little arrows to keep this README from turning into a book. Open **Command Center**, **Unified Files** and **Notepad** below for more screenshots, or [see everything at once](docs/public/GALLERY.md).

Select any screenshot to see it at full size. I used [archived reporting and demo data](docs/public/GALLERY.md#sources-and-photo-credits) for these examples.

### Global Feed

The [first screenshot](#preview) shows **For You**. Pick a topic in [Live Feed](docs/public/TOUR.md#view-4), follow each update in [Live Wire](docs/public/TOUR.md#view-5) or open [Watch](docs/public/GALLERY.md#watch) for video.

#### [Coverage Lens](docs/public/GALLERY.md#coverage-lens)

What counts toward NATO’s 5% spending goal? Open the story in **Coverage Lens** to compare AP and Al Jazeera with the [summit declaration](https://www.nato.int/en/about-us/official-texts-and-resources/official-texts/2025/06/25/the-hague-summit-declaration). Choose **By time** to see the order the reports appeared in your feed.

[![Coverage Lens showing the summit photo and a timeline for NATO, AP and Al Jazeera](docs/public/gallery/summit-coverage.jpg)](docs/public/gallery/summit-coverage.jpg)

*I wrote the demo summaries and used sample times. [Sources and photo credits](docs/public/NEWS_CREDITS.md#the-hague-june-2025)*

#### [Social Feed](docs/public/GALLERY.md#social-feed)

Open the links behind a group of posts. How many people are sharing the same report?

[![Demo notes linking to reporting on the Kīlauea eruption](docs/public/gallery/social-feed.jpg)](docs/public/gallery/social-feed.jpg)

#### [Radio](docs/public/GALLERY.md#radio)

Tune in to a local station while you read. Here I’ve picked Hawaiʻi Public Radio.

[![Hawaiʻi Public Radio and seven other stations in the Radio directory](docs/public/gallery/radio.jpg)](docs/public/gallery/radio.jpg)

#### [Timeline](docs/public/GALLERY.md#timeline)

The earliest bulletin here came out the night before Hurricane Beryl made landfall in Texas. Follow all five reports across two days, or switch to **Upcoming** to see scheduled events.

[![Hurricane Center bulletins from July 7 and 8 grouped by day](docs/public/gallery/timeline.jpg)](docs/public/gallery/timeline.jpg)

#### [Review](docs/public/GALLERY.md#review)

Here are four articles I saved about Kīlauea. **In Memory** and **Left out** show which reports made it into the library and which stayed out.

[![Saved reports on Kīlauea in the Review list](docs/public/gallery/review.jpg)](docs/public/gallery/review.jpg)

#### [Stock Desk](docs/public/GALLERY.md#stock-desk)

Open a symbol, check the trading session and compare its chart with your watchlist. The prices and chart data here are examples.

[![ETF overview, watchlist and six-month candlestick chart with synthetic prices](docs/public/gallery/stock-desk.jpg)](docs/public/gallery/stock-desk.jpg)

#### [Sports Desk](docs/public/GALLERY.md#sports-desk)

Pick **Add league** and choose **World Cup**. Here’s how the first four games in the [2022 round of 16](docs/public/NEWS_CREDITS.md#world-cup-december-2022) looked on the scoreboard.

[![Sports Desk showing four 2022 World Cup results with eight national flags, scores and venues](docs/public/gallery/sports-desk.jpg)](docs/public/gallery/sports-desk.jpg)

[Read the complete Global Feed walkthrough](docs/public/GALLERY.md#global-feed)

### More to explore

<details>
<summary><strong>Command Center · World Map · Ask Map · Notice Map · Alerts</strong></summary>

#### [Command Center](docs/public/GALLERY.md#command-center)

Use **Customize** to put headlines, video and your most mentioned places together. **Where the news is** colors each place by the number of stories about it.

[![Command Center brings together Kīlauea reporting, video, places in Memory and a news map](docs/public/gallery/command-center.jpg)](docs/public/gallery/command-center.jpg)

#### [World Map](docs/public/GALLERY.md#world-map)

Follow four reports about Hurricane Beryl in Texas on July 8, 2024. Turn on state borders in [Data layers](docs/public/GALLERY.md#map-layers) and place names in **Map display**.

[![Texas with country and state borders enabled, city labels, four Beryl reports and the Live Geo Feed](docs/public/gallery/world-map.jpg)](docs/public/gallery/world-map.jpg)

See the [Russia–Ukraine replay](docs/public/GALLERY.md#territorial-replay-in-ukraine) or explore [all six World Map views in 4K](docs/public/GALLERY.md#world-map-in-4k).

#### [A report on the map](docs/public/GALLERY.md#a-report-on-the-map)

Select Matagorda to read the [landfall bulletin](docs/public/gallery/map-report.jpg) beside nearby reports. In this view of The Hague, you can keep the flight data and regional briefing open while you read.

[![An open report from The Hague between the Benelux briefing and Live Geo Feed](docs/public/gallery/europe.jpg)](docs/public/gallery/europe.jpg)

#### [Ask Map](docs/public/GALLERY.md#ask-map)

What changed for Ukraine between the meetings in The Hague and Brussels? Check the reports that **Ask Map** can see before sending the question.

[![Ask Map expanded with a draft question about European commitments to Ukraine](docs/public/gallery/ask-europe.jpg)](docs/public/gallery/ask-europe.jpg)

#### [Ask Map timeline](docs/public/GALLERY.md#ask-map-timeline)

In the Texas example, the bars show when each of the four [reports in view](docs/public/gallery/ask-map.jpg) came out. Open the bulletin to check when the storm actually came ashore. Both questions are unsent drafts.

[![Ask Map with a draft question and a timeline of four July 8 reports in Central daylight time](docs/public/gallery/ask-map-timeline.jpg)](docs/public/gallery/ask-map-timeline.jpg)

*These app captures use archived reports and a [test map with credited geography](docs/public/GALLERY.md#map-data).*

#### [Notice Map](docs/public/GALLERY.md#notice-map)

Switch between **Airspace** and **Maritime**, search by area and open a notice. This example includes an outline off the coast of Portugal. These are sample notices. Check the issuing authority for current restrictions.

[![An illustrative Portugal advisory with an offshore outline and a list of notices by region](docs/public/gallery/notice-map.png)](docs/public/gallery/notice-map.png)

#### [A notice without an outline](docs/public/GALLERY.md#a-notice-without-an-outline)

Here the notice names Japan but supplies no usable outline. The chart shows the region with **Regional context only**. A country’s border can’t substitute for an airspace boundary. When even the region is unclear, the chart stays at world scale. Use the notice text to see what the issuer actually specified.

[![The chart centered on Japan with Regional context only and no invented boundary](docs/public/gallery/japan.png)](docs/public/gallery/japan.png)

#### [Alerts](docs/public/GALLERY.md#alerts)

Set a rule for a story that reaches four publishers in two hours. Check **Inbox** for matches and **Delivery** to choose which ones can interrupt you.

[![Alerts with More choices open, the publisher filter, saved rules and the Draft rule control](docs/public/gallery/alerts.jpg)](docs/public/gallery/alerts.jpg)

</details>

<details>
<summary><strong>Unified Files · Neural Map · Intel Search · Lens · Predictions · Analytics · Report Studio</strong></summary>

#### [Unified Files and Article Reader](docs/public/GALLERY.md#unified-files-and-article-reader)

Search by keyword or browse Sources, People, Events, Places and Topics. Open the landfall record and check both dates. The bulletin came out on July 8. The satellite image shows Beryl over the Gulf on July 7.

[![Unified Files with a summary of the Matagorda landfall advisory and a July 7 satellite image](docs/public/gallery/library.jpg)](docs/public/gallery/library.jpg)

#### [Neural Map](docs/public/GALLERY.md#neural-map)

Start with a record in Unified Files and choose **Show in Neural Map**. Follow the connections from the vents to the places that reported falling debris. I linked the records by hand for this walkthrough. Open a connection to check its supporting material.

[![A curated network connecting the summit vents, Highway 11, Hilo and the sources covering the eruption](docs/public/gallery/neural-map.png)](docs/public/gallery/neural-map.png)

#### [Intel Search](docs/public/GALLERY.md#intel-search)

Which reports describe wind speeds, and which describe what happened to people in Houston? Draft the question, review the selected sources and check which engine will receive them. The screenshot stops before sending the question.

[![Draft research question comparing sources on Beryl’s impact in Houston](docs/public/gallery/intel-search.png)](docs/public/gallery/intel-search.png)

#### [Lens](docs/public/GALLERY.md#lens)

Choose a picture, paste one or supply a web address. Inspect the file details and matches against material in Memory. Check what a search will send before starting it. A visually similar image is a lead. Look for the earliest source, caption and date before identifying the place.

[![Picture input with file, paste and web address options](docs/public/gallery/lens.jpg)](docs/public/gallery/lens.jpg)

#### [Predictions](docs/public/GALLERY.md#predictions)

As of July 8, would the National Hurricane Center classify Beryl as a tropical depression by July 9? Set the deadline and decide which bulletin would settle the question. This is a historical exercise. No model ran for the screenshot.

[![Draft question about Beryl’s classification by July 9 with criteria for checking the outcome](docs/public/gallery/predictions.jpg)](docs/public/gallery/predictions.jpg)

#### [Analytics](docs/public/GALLERY.md#analytics)

Follow the maximum sustained wind column from 70 mph to 80 mph and back down to 45 mph. The five advisories are unevenly spaced. Use the dates and Central times when comparing how fast conditions changed. **Outputs** keeps the results of earlier analysis.

[![Five Hurricane Center advisories with dates, Central times, storm classifications and maximum sustained winds in mph](docs/public/gallery/analytics.jpg)](docs/public/gallery/analytics.jpg)

#### [Report Studio](docs/public/GALLERY.md#report-studio)

Choose a brief and attach the advisories alongside the reporting from Houston. Give the time of each wind estimate, then explain what residents were dealing with after the storm weakened. Check the cited passages before sharing.

[![Choices for a research report, brief, explainer and other formats with source attachment controls](docs/public/gallery/report-studio.jpg)](docs/public/gallery/report-studio.jpg)

</details>

<details>
<summary><strong>Notepad · Echo Memos · External Apps · Tactical Tools · Recycle Bin · Launcher</strong></summary>

#### [Notepad](docs/public/GALLERY.md#notepad)

Keep a running note on Beryl’s first twelve hours in Texas. Record each time in the same time zone. Check **What Intel Search receives** before passing the note along, or save it to Memory beside the reporting.

[![Research notes on Beryl’s first twelve hours in Texas](docs/public/gallery/notepad.jpg)](docs/public/gallery/notepad.jpg)

#### [Echo Memos](docs/public/GALLERY.md#echo-memos)

Choose a recording you have permission to use or add a transcript passage. Compare the text with the original audio before quoting a name, number or date. The **Saved** view brings you back to the memo.

[![Audio import and manual transcript passage controls](docs/public/gallery/echo-memos.jpg)](docs/public/gallery/echo-memos.jpg)

#### [External Apps](docs/public/GALLERY.md#external-apps)

Choose which services to connect and what may appear in your inbox. Set who can interrupt you and review the permissions separately for each account. This screenshot is the initial view with no private correspondence. See [connection setup](docs/EXTERNAL_APPS_SETUP.md) before adding a service.

[![Empty inbox and account setup before any outside service is connected](docs/public/gallery/external-apps.jpg)](docs/public/gallery/external-apps.jpg)

#### [Tactical Tools](docs/public/GALLERY.md#tactical-tools)

Choose the tool that fits the evidence you have. For example, look up an aircraft registration and compare the registry date with a story. A registered owner and an operator can be different. Check the destination before sending a query to an outside service.

[![Lookup directory with examples for archives, documents, aircraft and maps](docs/public/gallery/tactical-tools.jpg)](docs/public/gallery/tactical-tools.jpg)

#### [Recycle Bin](docs/public/GALLERY.md#recycle-bin)

Look here first if you removed something by mistake. Restore a recoverable item before rebuilding it from scratch. Keep a separate backup of important work and the keys needed to read it.

[![Recycle Bin showing an empty recovery list](docs/public/gallery/recycle-bin.jpg)](docs/public/gallery/recycle-bin.jpg)

#### [Launcher and Setup](docs/public/GALLERY.md#launcher-and-setup)

Launch the workspace first if you want to look around. Open **Setup** when you need a map key, a media provider or a research engine. The [installation guide](INSTALL/AGENTS.md) walks through each connection and explains when you may need an account or billing.

[![Desktop Launcher with Setup and Launch options](docs/public/gallery/launcher.jpg)](docs/public/gallery/launcher.jpg)

</details>

## Your data and connections

Desktop data lives in a local profile. Connected services, feeds, maps and AI features
can send data to providers, incur charges or require accounts. Check
[connections and permissions](docs/EXTERNAL_APPS_SETUP.md) before enabling them.
Preserve your local encryption keys when migrating data.

## Help shape the preview

I’m [Alejandro Contreras Martinez](docs/public/ABOUT.md), and I’m building this on my own. The most useful thing you can do is try it on a question you actually have. Tell me what you figured out and where you got stuck.

I made God’s Eye [open source](LICENSE) because I want y’all to take it and run with it. Add a layer to World Map, build a whole new app on top of it, whatever you want.

If you make a video or write a review about God’s Eye, all I ask is that you give the project a little credit. Same goes if you build something on top of it or even if it just gave you the idea. Feel free to [send it my way](https://linktr.ee/godseye.alco) too. I’d love to see it.

[Optional donations](docs/public/DONATIONS.md) · [Join Discussions](https://github.com/ac595302-ctrl/gods-eye/discussions) · [Ways to contribute](CONTRIBUTING.md) · [Project wishlist](docs/public/REQUESTS.md) · [Where this is going](docs/public/VISION.md)

## Find your way around

| Folder | What's inside |
| --- | --- |
| [INSTALL](INSTALL/) | Platform helpers, troubleshooting and the [agent guide](INSTALL/AGENTS.md) |
| [docs/public](docs/public/) | [Tour and limits](docs/public/OVERVIEW.md), [architecture](docs/public/ARCHITECTURE.md), [desktop releases](docs/public/DESKTOP_PREVIEW.md) |
| [desktop](desktop/) | Electron, native helpers and packaging |
| [src](src/) | Features, shared UI and platform services |
| [scripts](scripts/) · [tests](tests/) | Builds, audits, performance budgets and isolated fixtures |

[Apache 2.0](LICENSE) · [Developer guide](docs/DEVELOPER_GUIDE.md) · [Report a security issue privately](SECURITY.md)

<details>
<summary><strong>Development checks and release process</strong></summary>

Use Node.js 24 and npm. For an integrated local browser development server use
`npm run dev` after `npm ci`. The desktop setup is described [separately](INSTALL/README.md).

```sh
npm run lint
npm run typecheck:strict-core
npm run typecheck:strict-platform
npm test
npm run build
npm run perf:budget
npm run perf:closure
```

Browser fixtures require Chromium and use isolated profiles. The
[release workflow](.github/workflows/release.yml) stages installers as drafts for review.
Public signing, live-provider checks and long resource tests require separate qualification.
See [license and third-party notices](docs/public/LICENSE_STATUS.md).
</details>
