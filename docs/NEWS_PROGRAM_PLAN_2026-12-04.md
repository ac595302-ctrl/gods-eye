# News and content program — plan (owner request, 4 December 2026)

**Owner goal.** Post accurate news — breaking posts or full articles, in an unbiased, opinionated or "unhinged"
voice, but always accurate — to X, a God's Eye News website, Bluesky, Instagram, Threads and Facebook. The work runs
end to end on one organized, geolocated Unified Memory. Every addition must lower total performance cost, match the
canonical schema, and keep the main media in focus (no bulky headers, no bolted-on panels).

This file is the plan of record. Recording a pass here is not delivery: each pass is delivered only when it is
installed and checked in the packaged app (see the working standards).

## What exists (read-only audit, 4 Dec 2026)

| Area | Today | Gap |
|---|---|---|
| Global Feed topics | Fixed list in `global-feed/ui/index.tsx` (`TOPICS`: World, Tech, Finance, Sports, Cyber). The server chooses articles by per-topic RSS source lists (`sourcePoolForTopic`, `unifiedNewsService.ts`). An unknown topic matches source names only (`CUSTOM`, 36 sources). | No per-topic keywords, no custom topics, no niches. The only keyword lists are global feed rules and For You patterns. |
| Topic vocabulary | `ARTICLE_TOPIC_REGISTRY` (`canonicalArticleTopics.ts`): about 156 concepts with multilingual aliases and parents. It sets up to three card hashtags at ingest; tags are stored on the canonical record. | The feed buttons do not use it. There is no `world` root. |
| Radio | None. | Radio Browser (free, open; descriptive User-Agent, DNS mirror discovery, one click call per play). |
| Geolocation | A deterministic server resolver (`articlePlaceResolver.ts`, gazetteer, no model) runs in a background sweep after admission. The place is stored on the article revision. World Map also geolocates live feeds again in the browser (`world-map/ui/index.tsx`, `extractNewsGeoPointBatch`). | Resolve the place at admission; World Map then reads the stored place and drops its own pass. |
| Sub-entities | `memory-hierarchy-v1`: schemes, a closure table, ancestor/descendant readers, issuer family (`platform/memory/server/hierarchy/`). | No person-in-organization or person-in-government scheme. No derived parent-to-parent connections. Company news is matched by text at read time, not linked to the issuer. |
| Report Studio | One fixed report prompt, a live markdown preview, PDF and JSON export, and saves to Memory (`report-studio/runtime`). | No templates, personas, formats, steering or publishing. |
| Publishing | None. X and Bluesky are read-only connectors. Gmail send and draft exist only as approval-gated connector operations. | All outbound targets. |
| Agent API | `scripts/godseye-mcp.ts` (stdio MCP, agent keys, scoped grants, operator approval for writes). It covers Gmail and X only. | Every feature: Memory, Feed, Report Studio, map capture, market data, alerts. |
| Alerts | Flashwire store and service, plus an automation engine with keyword match that sends to Intel Search and Report Studio context. | No keyword alert a user can set up; no hand-off to an agent harness. |
| Scenes vs Automations | Tactical Scene Creator, research scenes (inline answer frames), Neural scenes and World scenes share one word. Automations exist in the browser engine and as server research automations. | Merge or rename so each says what it does. |
| Market chart | `/api/chart` (1, 5, 15, 30, 60 min; D, W, M), `MarketChart.tsx` (lightweight-charts). | Intel Search and Report Studio cannot show it. |
| Map screenshot | None (only a Neural Map canvas capture for Build). | Needed for alert workflows. |

## Platform rules found (4 Dec 2026; sources in the Drive findings sheet)

- **X:** the API is now pay-per-use (about $0.015 a post, $0.20 for a post with a link). Automated accounts must
  show the "Automated" label and name the person who runs them. Replies triggered by keyword searches are not allowed.
  Posting needs the owner's own X developer key.
- **Grok ("Grokbot"):** no sanctioned way to post to X through Grok or the xAI API was found. A browser-automated
  Grok assistant got a user's X account frozen. **We will not build browser-automated posting.** The xAI API can
  *read* X (X Search; paid per post fetched), which fits Intel Search, not publishing.
- **Bluesky:** app password or OAuth; self-label the account as a bot.
- **Instagram:** needs a professional account, Page publishing authorization, and media on a public URL (the
  website can host it). **Threads:** 500 characters, 250 posts a day.
- **Agent harnesses:** Claude Code under a subscription is for ordinary use; automated services must use an API key.
  `codex exec` is documented for scripted use (an API key is recommended). **Antigravity's terms forbid using its
  sign-in in third-party software, so it is excluded.** OpenCode has no clear policy yet.
- **Emergency feeds:** NWS alerts need a User-Agent and are free. The OpenFEMA IPAWS archive is 24 hours late, so it
  is not live. USGS feeds update every minute.

## Rules every pass keeps

1. **Lower cost.** Each pass removes at least as much work as it adds: a second pass over the same data is retired
   when its replacement lands (for example, World Map's in-browser geolocation goes when admission sets the place).
2. **One store.** No new research store. Preferences use an existing owner (Global Feed's `news_collector_settings`).
   Research results go to Unified Memory under stable IDs.
3. **Evidence first.** Up to three hashtags, and only when the text supports them: no padding. A place only when the
   source supports it; uncertain places stay unresolved. Publisher location is never the event location.
   Derived connections ("US government ↔ NVIDIA through Huang–Trump") are computed when read and labelled as derived,
   never stored as facts.
4. **No model runs by opening a view.** Keyword suggestions, drafts and agent hand-offs run only on an explicit click,
   with the shared model and reasoning picker.
5. **Nothing public without the owner.** Publishing needs the owner's own sign-in or key and an explicit Send, or a
   standing rule the owner sets in the app. Event-scoped, never person tracking.

## Passes

**Pass 1 — Global Feed topics, keywords, niches and radio.**
- Topics menu at the topic row: rename, add, remove and reorder topics (label up to 18 characters). Each topic has
  up to 20 keywords. Built-in topics start from curated multilingual sets, drawn from the classifier's own aliases.
  The menu shows the keywords in use.
- A topic reads its own sources plus every source's articles that match its keywords or its classifier topic, so
  "World" also finds "global", "international" and similar terms.
- Niches: a chip row under the topics (for example Sports → Barcelona, Buffalo Bills). A niche narrows the feed, Watch
  and Radio to its keywords.
- "Suggest keywords" uses the shared model picker on a click; the default is the low-effort small model. Edits are
  versioned with Undo and Restore (the last 30 versions).
- Radio view: stations for the current topic or niche (news, sports, talk), with a player that stays across views.
  Police and emergency scanner sources wait for a terms review.
- Neural Map quick fixes: a legend switch beside Labels and Clusters, more space between the load buttons, and the
  two rings near the centre removed.

*Pass 1 status (4 Dec 2026, Claude self-review; test copy with synthetic data, Sonnet and Haiku UI testers).* Built
as planned. The topic set is one versioned server record (`/api/global-feed/topics`, 30 versions, conflicts refused);
the topic editor, Radio view and player load only when first used, so the feed's first load does not grow for them.
Radio lists only HTTPS streams the browser plays (MP3, AAC, Ogg/Opus) from Radio Browser, with ten-minute answer
caching and no stream through the app's server. The UI testers' findings were fixed before install: a niche no
longer shows the topic's last list while its own reply loads; Watch picks its featured video and scopes its X and
Reddit shelves to the niche; an empty niche says which keywords found nothing; a niche's radio stations must carry
the topic's tag; the editor fits the window. Owner feedback the same day: the section tabs went back to their
accepted spacing (Memory Review reads "Review"), and every listed station shows a logo checked and served by the app
(stations without one are not listed; a directory or platform site's icon and WordPress's placeholder do not count). Limits that remain: Timeline keeps the built-in categories; the
player lives while Global Feed is open; stations and favourites are not Memory records (favourites stay in this
browser); a niche finds stations by name or tag only; the Ask Feed dock does not yet read topic keywords.

**Pass 2 — Organized Memory.** Set the place at admission and retire World Map's in-browser geolocation. Add
person-in-organization and person-in-government hierarchy schemes, a reader for derived connections, and links from
issuer stories to the issuer when identity is supported. Add a mini Global Feed (topics and niches search) to World
Map's side panel.

*Pass 2 status (4 Dec 2026, Claude self-review; unit tests and a test copy with synthetic data).* **Places:** the
server decides every news place. A retained revision answers with the place stored at admission; other articles are
placed from the text World Map sends (title, summary, source, tags; never the web address or the publisher's
location), by the same deterministic resolver, with answers cached by content. World Map no longer downloads the
city catalogue or builds its index on open; it loads only for a typed place search. An unresolved answer is no
point; explicit coordinates in a record's metadata still place it. A new revision now shortens the place sweep's
rest, so it is placed in about one to two minutes instead of up to 30. **Schemes:** `affiliation` (founder, leader,
executive, board member, employee, member, advisor) and `government_office` (head of state, head of government,
minister, legislator, judge, official, diplomat); only a person is the child, and a country is not its government.
**Derived connections:** an organisation's record shows other organisations reached through recorded relations
between their people, each naming the relation it rests on; computed when read, labelled derived, never stored, and
never a relation between the organisations. **Issuer stories:** already served by the Stock Desk issuer news reader
(recorded links plus labelled name matches) and actor mention review (approved aliases); writing links from a name
match alone stays refused by rule, so no new code was added. The remaining gap is coverage: an issuer's approved
aliases extend automatic linking. **Map feed:** World Map's left panel has Layers and Feed tabs. Feed reads the same
topic record and feed route as Global Feed (topics, niches, keyword search); a placed story flies the map to its
place, an unplaced one opens in Reader. Limits: 30 stories a scope, 250 articles a place request, 12 derived
connections from up to 120 people.

**Pass 3 — Report Studio as a newsroom.** Templates: breaking post, inverted-pyramid news story, live update,
explainer, analysis, and opinion (labelled as opinion). Personas with editable system prompts (Neutral and verified,
Analyst, Opinionated, Irreverent — all bound by the accuracy rule). Rich-media choices, a live preview, and steering
during the run. Publish targets: clipboard, Bluesky, X (owner key), Threads, Instagram (via website media), website
export or webhook, Gmail draft, and hand-off to a Codex or OpenCode agent session.

*Pass 3 status (4 Dec 2026, Claude self-review; unit tests with synthetic data and mocked networks).* **Formats:**
research report, breaking post, news story (inverted pyramid), live update, explainer, analysis and opinion (the
first line says Opinion, and posts say "Opinion:"). **Voices:** Neutral and verified, Analyst, Opinionated and
Irreverent; each prompt is editable (400 characters, kept in this browser) and the accuracy rule always follows the
voice, so an edited voice cannot remove it. Format and voice are saved on the report and apply to the next turn;
choosing runs nothing. **Live preview and steering:** the existing draft preview, plus a Steer field while a report
runs; it sends one instruction to the running turn through the coordination room and starts nothing. **Publish
panel** (Read saved report, Publish): post text per platform from the headline and the whole sentences that fit (X
280, Threads 500, Bluesky 300; never cut); Copy; X and Threads open their own compose pages with the text, and the
operator posts there; Bluesky posts with the operator's app password only after a second confirmation that names
the account; a standalone web page download; an HTTPS website webhook (Settings, Integrations) sent only after a
confirmation; a Gmail draft through the existing approval flow; and a hand-off that opens Codex or OpenCode in
External Apps with the report and written instructions in the message box, sent only when the operator presses
Send. Agent keys cannot publish (403). **Not done:** Instagram and Facebook wait for the owner's professional
accounts and website hosting decision; no automated X posting by design.

**Pass 4 — Alerts and agents.** Keyword and topic alerts (the original Flashwire purpose) hand off to the chosen
agent with written instructions. The alert path runs: Intel Search → Memory (same IDs) → Report Studio → platform,
with the owner's approval. Also: World Map screenshot capture; a market chart in Intel Search and Report Studio;
Scenes and Automations merged or renamed; and the MCP/API extended to every feature, with grants and approvals, and
audited.

*Pass 4 status (5 Dec 2026, Claude self-review; unit and browser tests with synthetic data, TEST-COPY captures).*
**Alerts:** Global Feed → Alerts sets keyword, topic and publisher rules (whole words, accents ignored; publishers
compare by the canonical publisher key). Each newly retained article revision is checked after admission returns; a
match is a pointer to the canonical article and revision IDs, kept 30 days (500 at most). New matches arrive by a
server event stream (no timer) and show as one notification per burst. **Hand off** fills the chosen agent's
message box (Intel Search, Codex or OpenCode) with the rule's instructions and the matched articles; nothing is sent
or run until the operator presses Send. **World Map picture:** Map tools → camera button. The desktop app copies the
map area as drawn (the base map attribution stays in the picture); the PNG is kept once as an original and one "Map
capture" record holds the camera, look and public layers. It is saved work, not evidence about the place. A private
layer (Gmail) on the map blocks the picture. A browser cannot read the drawn map, so the button says so there.
**Market chart:** a research answer or report may carry a `godseye-market` block with only a symbol and range; the
app draws the Stock Desk chart from its own market data, so no model-written prices reach a chart. PDF export names
the chart and holds no prices for it. **Workflows:** Tactical Tools' Scene Creator is now Workflow Builder, and the
sidebar's Saved workflows shows one list (workflows and automations, each labelled). The word "scene" stays for
Neural Map and World Map views. **Agent API:** a God's Eye connector joins Gmail, X and Reddit in the connector
gateway, with MCP tools `godseye_memory_search`, `godseye_memory_record`, `godseye_alert_matches` and
`godseye_alert_propose`. Each capability has an operator switch (off by default) and a per-key grant; reads return
only records a cloud model may read; a proposed alert exists only after operator approval; every call is rate
limited and audited. **Agent writes and candles (5 Dec, later):** three more capabilities, each with its own switch
and grant. `godseye_report_draft` proposes a Report Studio draft; the approval shows the whole text and names each
cited record, and after approval the draft is one canonical Report Studio record (its sources are its parent records,
so their grants apply), which Report Studio's library reads back. `godseye_map_picture_request` asks for a picture of
a place; after approval World Map shows the request by its camera button the next time it opens, and the operator
chooses Take picture (the map moves there and waits until the camera is still) or Decline;
`godseye_map_picture_requests` tells the agent the outcome and the picture's record ID. `godseye_market_candles` reads
candles through Stock Desk's own chart reader and cache; intraday comes only from real-time sources, so a symbol with
none returns no candles and says why. A refusal after approval (a Memory switch turned off, a source no longer
readable) is recorded as "failed, nothing saved". The approval inbox now shows these proposals, and alert proposals,
as readable previews; before this it could approve Gmail actions only, so agent alert proposals could not be
approved. **Alert decisions and citation checks (7 Dec):** two more capabilities, each with its own switch and grant.
`godseye_alert_matches` now gives each alert's ID, state and latest decisions (what, who, when; never the operator's
notes). `godseye_alert_decide` proposes up to 20 decisions (handled, dismissed, snoozed, reopened, important, not
important); the approval names each alert, and after approval each decision is kept in the alert's history and its
Unified Memory record as the agent's. `godseye_citation_check` returns link and quote verdicts only: a quote is looked
up only in records an agent may read, and no source text or position reaches the agent. **Not done:** an alert path
that publishes (publishing stays with the owner).

**Pass 5 — Neural Map and storage.** Node design, clustering and library; storage compression, with Drive offload
only where proven by a restore.

*Pass 5 status (5 Dec 2026, Claude self-review; unit and browser tests with synthetic data, TEST-COPY captures).*
**Nodes:** each record is a solid chip in its type colour with a light rim and a crisp white sign (a 192 px sign
atlas, twice the old one), in place of a near-black disc with a heavy ring; sources stay quieter than subjects. A
recorded link takes a little of each end's colour while nothing is chosen; derived and inferred links stay neutral.
**Clusters:** Clusters now names each group of five or more (the ten largest) after its most-linked subject, never
a source, with its member count ("Politics · 20 records"). The name is drawn in the map's own scene above its cloud,
keeps clear of the legend, arrangement row and camera controls, and a smaller group's name gives way where two
would overlap. It follows orbit and zoom with no extra frame loop; the screen-reader status lists every name.
**Library:** list rows show whole leading sentences (about 320 characters); a publisher's WordPress footer ("The
post … first appeared on …") and the cut sentence before its "[…]" are left out of the display. Stored source text
is unchanged. **Storage:** not changed in this pass. Packing actor results (about 155 MB) was tried and withdrawn:
the backfill's pending count reads `coverageVersion` from that JSON for every row, so packed rows would need a
decode per row in each batch, and the review search would miss them. It needs a `coverage_version` column first.
Drive offload stays blocked on the owner's Google client and sign-in; nothing is offloaded without a proven restore.

## Owner decisions open

- X posting cost and key (pay-per-use; links cost more). Grok: reading X through the xAI API (paid) — yes or no?
- Instagram and Facebook need a professional account and a Page; the website must host media.
- Website: where it is hosted (static export to a host the owner picks, or a webhook).
- Hashtags: the owner asked for three on everything; the standards allow only supported tags (no padding). Proposal:
  improve coverage, keep evidence-only.
- Build's default node limit of 1,000,000 (asked earlier).
