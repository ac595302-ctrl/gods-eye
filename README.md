[![Install](docs/public/tabs/install.svg)](INSTALL/README.md) [![Install with an agent](docs/public/tabs/agent.svg)](INSTALL/AGENTS.md) [![Docs](docs/public/tabs/docs.svg)](docs/public/README.md) [![Gallery](docs/public/tabs/gallery.svg)](docs/public/GALLERY.md) [![History](docs/public/tabs/history.svg)](docs/public/HISTORY.md) [![Vision](docs/public/tabs/vision.svg)](docs/public/VISION.md) [![About me](docs/public/tabs/about.svg)](docs/public/ABOUT.md) [![Donations](docs/public/tabs/donations.svg)](docs/public/DONATIONS.md)

<a id="preview"></a>
<div align="center">
  <img src="docs/public/preview-icon.png" width="148" alt="God's Eye desktop icon">
  <h1>God's Eye Preview</h1>
  <p><strong>The world in context.</strong></p>
</div>

**[Download the desktop app](https://github.com/ac595302-ctrl/gods-eye/releases)** · [First minute without API keys](docs/public/INSTALLATION.md#your-first-minute) · [Visual tour](docs/public/TOUR.md) · [Explore every feature](docs/public/GALLERY.md) · [Contribute](CONTRIBUTING.md)

God’s Eye Preview is an open source desktop app for following breaking news, comparing coverage and connecting the people and places behind a story.

Start in **Global Feed**. Read the wire as reports come in, watch live video or listen to radio. Open **World Map** to see what else is happening nearby. Pick two reports, ask what changed between them and check the original sources. Keep the articles, connections and your own notes together for the next time the story breaks.

[![Global Feed showing reports on diplomacy, heat and spaceflight](docs/public/gallery/edition.jpg)](docs/public/gallery/edition.jpg)

*Global Feed · June 2025. A meeting in The Hague, a US heat wave and the arrival of Axiom Mission 4. I wrote the demo headlines and summaries. [Reporting and photo credits](docs/public/NEWS_CREDITS.md)*

<table>
  <tr>
    <td width="50%" valign="top"><a href="docs/public/gallery/situation.jpg"><img width="100%" src="docs/public/gallery/situation.jpg" alt="Benelux in Night view with the Situations briefing open, aircraft over the region and eight reports in the Live Geo Feed"></a><br><strong>World Map</strong> · Follow a region</td>
    <td width="50%" valign="top"><a href="docs/public/gallery/watch.jpg"><img width="100%" src="docs/public/gallery/watch.jpg" alt="Kīlauea erupting in a paused Watch view"></a><br><strong>Watch</strong> · Open a live camera</td>
  </tr>
  <tr>
    <td width="50%" valign="top"><a href="docs/public/gallery/radio.jpg"><img width="100%" src="docs/public/gallery/radio.jpg" alt="Hawaiʻi Public Radio and seven other stations in the Radio directory"></a><br><strong>Radio</strong> · Listen while you read</td>
    <td width="50%" valign="top"><a href="docs/public/gallery/summit.png"><img width="100%" src="docs/public/gallery/summit.png" alt="A hand built graph linking the meeting to people and countries"></a><br><strong>Neural Map</strong> · Connect the people behind a story</td>
  </tr>
</table>

[Ask about a region](docs/public/TOUR.md#view-3) · [Compare news coverage](docs/public/TOUR.md#view-6) · [Explore map layers](docs/public/TOUR.md#view-9) · [See what’s in preview](docs/public/OVERVIEW.md#limits)

## Get the desktop app

**[Desktop downloads](https://github.com/ac595302-ctrl/gods-eye/releases)** · **[Download source ZIP](https://github.com/ac595302-ctrl/gods-eye/archive/refs/heads/main.zip)** · [Install with an agent](INSTALL/AGENTS.md)

The desktop downloads include the full Electron app. Choose the Apple silicon DMG, Windows x64 installer, or Linux x64 package. Check the signing notes and checksums on the release page.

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

The [full gallery](docs/public/GALLERY.md) includes a tour through European diplomacy, US public radio, Kīlauea and Hurricane Beryl. The screenshots use archived material and demo data.

### Global Feed

The [preview](#preview) opens with **For You**. Pick a topic in **Live Feed**, follow updates in **Live Wire**, queue a video in **Watch** or compare publishers in **Coverage Lens**. Here’s what I’d open next.

<table>
  <tr>
    <td width="50%" valign="top"><a href="docs/public/gallery/social-feed.jpg"><img src="docs/public/gallery/social-feed.jpg" alt="Demo notes linking to reporting on the Kīlauea eruption" width="100%"></a><br><strong>Social Feed</strong> · Compare posts on one story</td>
    <td width="50%" valign="top"><a href="docs/public/gallery/coverage-lens.jpg"><img src="docs/public/gallery/coverage-lens.jpg" alt="Coverage Lens groups three reports about Beryl’s Texas landfall above individual storm updates" width="100%"></a><br><strong>Most covered</strong> · Find stories across outlets</td>
  </tr>
  <tr>
    <td width="50%" valign="top"><a href="docs/public/gallery/radio.jpg"><img src="docs/public/gallery/radio.jpg" alt="Hawaiʻi Public Radio and seven other stations in the Radio directory" width="100%"></a><br><strong>Radio</strong> · Listen to a local station</td>
    <td width="50%" valign="top"><a href="docs/public/gallery/timeline.jpg"><img src="docs/public/gallery/timeline.jpg" alt="Hurricane Center bulletins from July 7 and 8 grouped by day" width="100%"></a><br><strong>Timeline</strong> · Separate reports from events</td>
  </tr>
  <tr>
    <td width="50%" valign="top"><a href="docs/public/gallery/review.jpg"><img src="docs/public/gallery/review.jpg" alt="Saved reports on Kīlauea in the Review list" width="100%"></a><br><strong>Review</strong> · Find saved articles</td>
    <td width="50%" valign="top"><a href="docs/public/gallery/stock-desk.jpg"><img src="docs/public/gallery/stock-desk.jpg" alt="ETF overview, watchlist and six-month candlestick chart with synthetic prices" width="100%"></a><br><strong>Stock Desk</strong> · Inspect a chart and its session</td>
  </tr>
</table>

[![Global Home showing illustrative final scores, team records and venues across leagues](docs/public/gallery/sports-desk.jpg)](docs/public/gallery/sports-desk.jpg)

*Sports Desk · Switch from a global scoreboard to a league or team. The scores and matchups are examples.*

[Read the complete Global Feed walkthrough](docs/public/GALLERY.md#global-feed)

<details>
<summary><strong>Command Center, World Map, Ask Map, Notice Map and Alerts</strong></summary>

**[Command Center](docs/public/GALLERY.md#command-center)**

Use **Customize** to choose what you want beside the headlines. The Memory widget surfaces subjects gaining coverage. **Where the news is** colors places by story count and gives you a headline to start from. A larger count means more reporting at that location. It says nothing about severity.

[![Command Center brings together Kīlauea reporting, video, places in Memory and a news map](docs/public/gallery/command-center.jpg)](docs/public/gallery/command-center.jpg)

**[World Map](docs/public/GALLERY.md#world-map)**

Follow four reports about Hurricane Beryl through Texas on July 8, 2024. Turn on state borders, open the landfall bulletin and expand [Ask Map](docs/public/GALLERY.md#ask-map) to compare publication times. Both questions are unsent drafts.

<table>
  <tr>
    <td width="50%" valign="top"><a href="docs/public/gallery/world-map.jpg"><img src="docs/public/gallery/world-map.jpg" alt="Texas with country and state borders enabled, city labels, four Beryl reports and the Live Geo Feed" width="100%"></a><br><strong>World Map</strong> · State lines and place names</td>
    <td width="50%" valign="top"><a href="docs/public/gallery/map-report.jpg"><img src="docs/public/gallery/map-report.jpg" alt="Matagorda selected with the 4 a.m. National Hurricane Center bulletin, a July 7 satellite image and nearby reports" width="100%"></a><br><strong>A report on the map</strong> · The landfall bulletin</td>
  </tr>
  <tr>
    <td width="50%" valign="top"><a href="docs/public/gallery/ask-map.jpg"><img src="docs/public/gallery/ask-map.jpg" alt="Expanded Ask Map with four dated reports, a source list and an unsent question about changes since landfall" width="100%"></a><br><strong>Ask Map</strong> · A question about four reports</td>
    <td width="50%" valign="top"><a href="docs/public/gallery/ask-map-timeline.jpg"><img src="docs/public/gallery/ask-map-timeline.jpg" alt="Ask Map Timeline with a 24-hour histogram and four reports dated July 8 in Central daylight time" width="100%"></a><br><strong>Ask Map timeline</strong> · Publication times in CDT</td>
  </tr>
</table>

*These app captures use archived reports and a [test map with credited geography](docs/public/GALLERY.md#map-data).*

**[Notice Map](docs/public/GALLERY.md#notice-map)**

Switch between **Airspace** and **Maritime**, search by area and select a notice. For a current notice with source geometry, the chart fits the supplied outline. Check the issuing authority, scope, effective window and exceptions. Nearby notices can overlap while applying to different operators.

[![An illustrative Portugal advisory with an offshore outline and a list of notices by region](docs/public/gallery/notice-map.png)](docs/public/gallery/notice-map.png)

**[A notice without an outline](docs/public/GALLERY.md#a-notice-without-an-outline)**

Here the notice names Japan but supplies no usable outline. The chart shows the region with **Regional context only**. A country’s border can’t substitute for an airspace boundary. When even the region is unclear, the chart stays at world scale. Use the notice text to see what the issuer actually specified.

[![The chart centered on Japan with Regional context only and no invented boundary](docs/public/gallery/japan.png)](docs/public/gallery/japan.png)

**[Alerts](docs/public/GALLERY.md#alerts)**

Choose a rule for the change you care about. A first report from several accounts and a story covered by several publishers are different triggers. Check the time window and the sources that fired the rule. Review the **Inbox** and **Delivery** settings separately so you know which matches can interrupt you.

[![Alert rules for breaking reports, market changes, sports and data thresholds](docs/public/gallery/alerts.jpg)](docs/public/gallery/alerts.jpg)

</details>

<details>
<summary><strong>Unified Files, Neural Map, Intel Search, Lens, Predictions, Analytics and Report Studio</strong></summary>

**[Unified Files and Article Reader](docs/public/GALLERY.md#unified-files-and-article-reader)**

Search by keyword or browse Sources, People, Events, Places and Topics. Open the landfall record and check both dates. The bulletin came out on July 8. The satellite image shows Beryl over the Gulf on July 7.

[![Unified Files with a summary of the Matagorda landfall advisory and a July 7 satellite image](docs/public/gallery/library.jpg)](docs/public/gallery/library.jpg)

**[Neural Map](docs/public/GALLERY.md#neural-map)**

Start with a record in Unified Files and choose **Show in Neural Map**. Follow the connections from the vents to the places that reported falling debris. I linked the records by hand for this walkthrough. Open a connection to check its supporting material.

[![A curated network connecting the summit vents, Highway 11, Hilo and the sources covering the eruption](docs/public/gallery/neural-map.png)](docs/public/gallery/neural-map.png)

**[Intel Search](docs/public/GALLERY.md#intel-search)**

Which reports describe wind speeds, and which describe what happened to people in Houston? Draft the question, review the selected sources and check which engine will receive them. The screenshot stops before sending the question.

[![Draft research question comparing sources on Beryl’s impact in Houston](docs/public/gallery/intel-search.png)](docs/public/gallery/intel-search.png)

**[Lens](docs/public/GALLERY.md#lens)**

Choose a picture, paste one or supply a web address. Inspect the file details and matches against material in Memory. Check what a search will send before starting it. A visually similar image is a lead. Look for the earliest source, caption and date before identifying the place.

[![Picture input with file, paste and web address options](docs/public/gallery/lens.jpg)](docs/public/gallery/lens.jpg)

**[Predictions](docs/public/GALLERY.md#predictions)**

As of July 8, would the National Hurricane Center classify Beryl as a tropical depression by July 9? Set the deadline and decide which bulletin would settle the question. This is a historical exercise. No model ran for the screenshot.

[![Draft question about Beryl’s classification by July 9 with criteria for checking the outcome](docs/public/gallery/predictions.jpg)](docs/public/gallery/predictions.jpg)

**[Analytics](docs/public/GALLERY.md#analytics)**

Follow the maximum sustained wind column from 70 mph to 80 mph and back down to 45 mph. The five advisories are unevenly spaced. Use the dates and Central times when comparing how fast conditions changed. **Outputs** keeps the results of earlier analysis.

[![Five Hurricane Center advisories with dates, Central times, storm classifications and maximum sustained winds in mph](docs/public/gallery/analytics.jpg)](docs/public/gallery/analytics.jpg)

**[Report Studio](docs/public/GALLERY.md#report-studio)**

Choose a brief and attach the advisories alongside the reporting from Houston. Give the time of each wind estimate, then explain what residents were dealing with after the storm weakened. Check the cited passages before sharing.

[![Choices for a research report, brief, explainer and other formats with source attachment controls](docs/public/gallery/report-studio.jpg)](docs/public/gallery/report-studio.jpg)

</details>

<details>
<summary><strong>Notepad, Echo Memos, External Apps, Tactical Tools, Recycle Bin and Launcher</strong></summary>

**[Notepad](docs/public/GALLERY.md#notepad)**

Keep a running note on Beryl’s first twelve hours in Texas. Record each time in the same time zone. Check **What Intel Search receives** before passing the note along, or save it to Memory beside the reporting.

[![Research notes on Beryl’s first twelve hours in Texas](docs/public/gallery/notepad.jpg)](docs/public/gallery/notepad.jpg)

**[Echo Memos](docs/public/GALLERY.md#echo-memos)**

Choose a recording you have permission to use or add a transcript passage. Compare the text with the original audio before quoting a name, number or date. The **Saved** view brings you back to the memo.

[![Audio import and manual transcript passage controls](docs/public/gallery/echo-memos.jpg)](docs/public/gallery/echo-memos.jpg)

**[External Apps](docs/public/GALLERY.md#external-apps)**

Choose which services to connect and what may appear in your inbox. Set who can interrupt you and review the permissions separately for each account. This screenshot is the initial view with no private correspondence. See [connection setup](docs/EXTERNAL_APPS_SETUP.md) before adding a service.

[![Empty inbox and account setup before any outside service is connected](docs/public/gallery/external-apps.jpg)](docs/public/gallery/external-apps.jpg)

**[Tactical Tools](docs/public/GALLERY.md#tactical-tools)**

Choose the tool that fits the evidence you have. For example, look up an aircraft registration and compare the registry date with a story. A registered owner and an operator can be different. Check the destination before sending a query to an outside service.

[![Lookup directory with examples for archives, documents, aircraft and maps](docs/public/gallery/tactical-tools.jpg)](docs/public/gallery/tactical-tools.jpg)

**[Recycle Bin](docs/public/GALLERY.md#recycle-bin)**

Look here first if you removed something by mistake. Restore a recoverable item before rebuilding it from scratch. Keep a separate backup of important work and the keys needed to read it.

[![Recycle Bin showing an empty recovery list](docs/public/gallery/recycle-bin.jpg)](docs/public/gallery/recycle-bin.jpg)

**[Launcher and Setup](docs/public/GALLERY.md#launcher-and-setup)**

Launch the workspace first if you want to look around. Open **Setup** when you need a map key, a media provider or a research engine. The [installation guide](INSTALL/AGENTS.md) walks through each connection and explains when you may need an account or billing.

[![Desktop Launcher with Setup and Launch options](docs/public/gallery/launcher.jpg)](docs/public/gallery/launcher.jpg)

</details>

## Your data and connections

Desktop data lives in a local profile. Connected services, feeds, maps and AI features
can send data to providers, incur charges or require accounts. Check
[connections and permissions](docs/EXTERNAL_APPS_SETUP.md) before enabling them.
Preserve your local encryption keys when migrating data.

## Help shape the preview

I'm [Alejandro Contreras Martinez](docs/public/ABOUT.md), and I'm building this on my own. The most useful thing you can do is try it on a question you actually have. Tell me what you figured out and where you got stuck. If you build something on top of it, I'd love to see it.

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
