# Research workflow benchmark: headline to defensible view, and back weeks later

Date: 7 December 2026. Source: `claude/foundation-closeout`. Status: the audit, the benchmark design, the first built
change (thesis timeline with an as-of replay) and its browser check are done; later the same day, research as of a date
(gap 2), the story in Send reporting (gap 5) and research from a thesis view (phase 2, in part). Nothing here claims that the app beats a
human baseline: no human baseline has been measured.

The job to beat: notice a catalyst, group duplicate coverage, find the original evidence, map the companies and
exposures, form or revise a thesis, produce a usable brief, keep monitoring it. The bar: someone comes in with a headline,
leaves with a defensible view, then returns weeks later and immediately understands what changed and what to do next.

## 1. Audit of the current path (static, at 426fcdf2)

| Step | Status | What travels, what is lost |
| --- | --- | --- |
| Feed card and duplicate grouping | Working | Coverage clusters are a client view over loaded articles; a cluster is not kept as a story record. |
| Entity, place and date extraction | Partial | Entities, events and places are kept per article revision. No claim, quantity or stance object; only the publication date. |
| Article revision tracking | Partial | Headline, date and text length are compared; a changed claim is not named. |
| Feed to research handoff | Working | Only article and revision ids (and an optional passage) travel. The cluster, entities and places are rebuilt by the agent. |
| Shared memory retention | Working for answers, partial for claims | Answers with cited evidence are kept and reused across sessions. Citations are inline `[n]`, not claim-to-source rows. |
| Company and exposure mapping | Partial | Instrument and issuer are distinct records. Company news is matched by text at read time; no story-to-instrument map with direction and reason. |
| Thesis or investigation object | Partial before this change | An investigation was a collection with a revision counter. Claims lived in one chat (80 at most). No belief history. |
| Point-in-time (as-of) view | Partial | The as-of evidence pack exists for forecasts only. No other surface could say "as of a date". |
| Change alerts | Partial | Keyword alerts on new revisions; source-hash watches that expire after at most 7 days. |
| Brief output | Partial | PDF, JSON and Unified Files from Report Studio; no memo layout; no as-of cutoff. |
| Model cost | Working, gated | Every model step needs the signed-in research account; feed, grouping, places, alerts, handoff and exports need none. |

Needs credentials or paid calls: Reader analysis, Intel Search answers, Report Studio drafting, forecasts, background
article analysis. Needs nothing: everything in the replay below.

## 2. Benchmark: three jobs

Each job has a clean first run, messy input, conflicting sources and a follow-up weeks later. The manual baseline is a
description of the steps, not a measurement.

### Job A. Equity thesis update

- Input: a holding with a written thesis; a new earnings-related headline arrives with three near-duplicate reports and one
  report that misnames the company.
- Manual baseline: read the reports, find the filing or release, compare it with the old memo, recompute the key numbers in a
  spreadsheet, rewrite the memo, set a reminder.
- What a strong practitioner does that the app did not: keeps the old memo and why it changed; separates the issuer from its
  listed instrument; checks the original filing, not the coverage; writes what would change the view.
- Clearly better: the prior view and its sources open at once; the new report is placed as "after the latest view"; the
  misnamed company is shown as a bad entity match; duplicates collapse to one story; the revised view records its reason;
  numbers are computed from retained data, never typed.
- Follow-up: six weeks later the view opens with "since you were here" and the sources that arrived after the last view.

### Job B. Energy catalyst replay (built: the sample in the app)

- Input: a June 2022 U.S. LNG export plant fire. Three stages: the first outage report, the operator's longer restart
  estimate five days later, and the government analysis a month later. A later note follows the last stage.
- Manual baseline: collect the releases and the data table, rebuild what was known on each date by hand, compute the price
  move up to each date, keep each later fact out of the earlier write-up.
- What the app now does: each stage is a dated view; it may cite only collected sources public by its date; calculations
  read only the values known by then (a day's price counts from the next day); the replay hides later sources; each stage
  lists what changed and why; the brief for a stage holds only that stage's sources.
- Conflicting sources in the sample: the government's weekly note prints slightly different daily prices from its own
  daily table (recorded as a source note); the first duration claim is a report of the operator's statement whose original
  is not collected (marked "Reported; original not collected" until the operator's own release replaces it).

### Job C. Source-backed explainer

- Input: a contested topic with a primary source, two secondary explainers that disagree and a social post.
- Manual baseline: read everything, trace each claim to the primary source, write the piece with links.
- Clearly better: each fact in the brief cites a numbered source; inferences and open questions are separate; the reported
  claim without its original is labelled; the piece can be regenerated later as of its publication date.

## 3. What each stage of the replay knew (built and checked)

| Stage (as of) | Sources known | Price data known through | Computed change from the last close before the fire | What changed in the view |
| --- | --- | --- | --- | --- |
| 9 Jun 2022, end of day | 1 of 5 | 8 Jun | +1.6% (the spot price had not yet traded on the news) | First view: weeks-long outage, modest bearish factor |
| 14 Jun 2022, 9:00 CT | 2 of 5 | 13 Jun | −3.0% (the 14 Jun drop is not yet known) | Restart moved to about 90 days partial, late 2022 full; cause added; the cause question dropped; the duration fact now comes from the original source |
| 19 Jul 2022, end of day | 4 of 5 | 18 Jul | −17.6%; low $5.65 on 6 Jul | Capacity share, export and price forecasts added; storage exposure added |
| After the last view | 5 of 5 | — | — | The 25 Jul note (partial restart in early October) is listed as "after this view" until a new view reflects it |

Data: public U.S. government releases and a daily spot price table (public domain), one operator press release (short
paraphrase with its address). The views are labelled as sample views written from the sources public at each date.

## 4. Measures

| Measure | Definition | Current value (browser check, isolated fixture server) |
| --- | --- | --- |
| Actions to a verified view | Clicks from the app to the latest view with its sources | 3 (sidebar, open the sample, open the timeline) |
| Time to the latest view | Wall time for those actions on the fixture server | 1.28 s in one run (8 actions for the whole check, 11.2 s); `tests/e2e/thesis-replay.spec.ts` logs it each run |
| Citation coverage | Facts that cite at least one collected source | 100% by contract: a fact without a source is refused |
| Later-fact leaks | Claims citing a source or value not public by the view's date | 0: refused on save; checked for every stage |
| Repeated-run consistency | The same inputs give the same numbers | Deterministic: no model in the replay; numbers are checked against hand-worked values |
| Prior thesis survives a new session | The history reads back after a reload and from a new server-side reader | Yes (unit and browser checks) |
| Cost per completed case | Model calls during the replay | 0 |
| Duplicate noise | Near-duplicate reports per story | Not measured yet (Job A) |

What is not measured: a human doing the same jobs. Until then the app is not described as faster or better than the
manual baseline.

## 5. Ranked gaps

1. No durable thesis with belief history. **Built**: dated views on the investigation's own Memory record, append-only,
   withdrawable, with what changed and why.
2. No as-of view outside forecasts. **Built for investigations**: choosing a view hides later sources and later data.
   **Built for Feed, Intel Search and Report Studio**: one calendar day in the reader's time zone ends the evidence. The
   Feed shows the saved reporting published by the end of that day; Ask Feed, Intel Search and Report Studio research
   stop at it: Feed search, overview and reads, Unified Memory search and reads, filings and price history return only
   sources dated by then, and later or undated sources are withheld and counted. Live quotes, live scores, the current map
   and plugins are not offered in that turn. The model's own public web search cannot be limited by date: the model is
   told so, and each answer names every cited web source dated after the day, or not dated. Each turn keeps its date in
   the saved conversation. Map, Neural Map and Stock Desk research refuse a date, because they read the present view.
3. Claim-to-source not structured. **Built for theses**: each claim cites collected sources; numbered in the view and the
   brief, with a "Sources cited" list under the claims. Intel answers still cite inline.
4. No "what changed since your last visit". **Built for investigations**: since-visit summary and "after this view" sources.
   Alerts on substantive change are still keyword-based. **Built**: "Watch for new stories" on an investigation drafts a
   Global Feed keyword alert from its market symbols and named records; nothing is saved until the operator saves it.
   The investigation's evidence watch (source hashes) is still only on Intel Search conversations.
   **Built**: the investigation's Watch menu has both choices: the drafted keyword alert, and Follow for its collected
   Unified Memory records (at most 40), so new linked records, new reports and a corrected revision show in Needs
   attention, under Changed. A collected story that is not yet a Memory record is not followed; the menu says so.
5. Handoff carries identity only: the cluster, entities and places are rebuilt by the agent. **Built**: the server now
   returns, with each handed-off article, the people, organizations, places, market instruments and topics that its
   stored, non-rejected Memory relations link it to (at most 12, each with the recorded link and record), and the saved
   place. The Intel Search and Report Studio drafts list them by type. A linked record must be live, public or internal
   and clear of quarantine; the client cannot supply them. **Built**: the story travels too. The server reads the stored
   story each sent article belongs to (a Feed coverage cluster becomes one story when it is admitted) and its other
   current reports, at most 8, newest first, each checked like a sent article. The Report Studio and Intel Search drafts
   list each story once, with the other reports' publishers, dates and titles; the Send dialog says that they go with
   the drafts.
6. Story-to-company exposure is manual: exposures are typed in the view; no suggestion from linked records yet. **Built**:
   on request, the composer suggests collected market instruments, organizations and places, and the organizations, market
   instruments and places that collected records are linked to in Memory. Each suggestion names the item or link it rests on; an added
   one starts as Unclear with that basis as its reason. **Built**: the issuer of each collected market instrument (at
   most three) is read through the Stock Desk Issuer card's Memory read; its reported suppliers, customers, competitors,
   owners and holdings (at most four per instrument) are suggested with the link and its review state as the basis.
   People and unclassified links are not suggested. Memory only; no provider or model call.
7. Evidence watches expire after 7 days, so a thesis left alone for weeks has no watch. **Built**: a watch can run 30 or
   90 days, checked every 6 hours or daily; checks stay local, with no model.
8. Data series enter a thesis only through a sample; no import from Analytics or Stock Desk history yet. **Built**: a
   series comes from Stock Desk's daily closes (unit from the provider, or refused) or from two columns of a CSV or TSV
   table in Analytics (unit stated by the operator). A price series adds newer values without changing kept ones.
9. No memo layout in Report Studio; the thesis brief is Markdown. **Partly built**: Report Studio has a "Decision memo"
   format (one recommendation sentence, evidence against, risks, open questions, the decision asked for) and a "Company
   brief" format. **Built**: the thesis Brief menu opens a view in Report Studio with the Decision memo format and the
   whole brief as context; nothing runs until the operator generates. Report Studio does not yet hide sources published
   after the view's date from its own research (the request asks it to cite none).
   **Built**: the report keeps the view's date. The report and its PDF name every cited source dated after that date
   ("must not support this report") and every source with no publication date; nothing is hidden or rewritten.
   **Built**: Report Studio's research tools now stop at the view's date (gap 2). The model's own public search cannot
   be date-filtered; the report still names any such source.
10. Replays need a seeded Memory helper for browser checks of other surfaces. **Built**: `tests/e2e/memorySeed.ts` seeds
    sourced notes (through Notepad's Save to Memory), plain records and recorded links through the app's own routes, and
    removes them; the handoff spec uses it. Synthetic, test server only.

Smallest change that improves the full workflow: gap 1 with 2, 3 and 4 for investigations (built). It touches
`src/shared/investigationThesis.ts`, `src/features/investigations/server/investigationRecords.ts`,
`src/features/investigations/shared/thesisSamples.ts`, `src/features/investigations/ui/InvestigationThesis.tsx`,
`InvestigationFiles.tsx`, `InvestigationWorkspace.tsx` and the investigations client.

## 6. Phased plan with acceptance tests

- **Phase 1 (done).** Thesis views, leak guard, computed calculations, change lists, since-visit, brief, the sample replay.
  Acceptance: `tests/investigationThesis.test.ts` and `tests/e2e/thesis-replay.spec.ts` pass; no model call in the replay.
- **Phase 2.** Draft a view from an investigation: hand the investigation's sources (as of a date) to Intel Search through
  the as-of evidence pack; the answer comes back as claims with numbered sources for the operator to accept. Import a data
  series from Analytics or Stock Desk history. Acceptance: a drafted view never cites a later source; the series keeps its
  source and units; declining the draft spends nothing further. **Partly built**: the thesis Brief menu has "Research as
  of this view", which opens an unsent Intel Search draft with the view and its numbered sources, at the view's date, so
  the app's research tools stop at it. The series import is built (gap 8). Still open: accepting the answer's findings
  as claims of a new view (today the operator records the view).
- **Phase 3.** Monitoring: a thesis watch with no 7-day expiry that flags a new source matching the thesis subjects and
  marks the claims it bears on; a Feed card carries its cluster and entities into the handoff. Acceptance: a new matching
  article appears as "after this view" on the thesis and in the notification deck within one feed cycle; no model run.
- **Phase 4.** Exposure suggestions from linked records (issuer, instrument, place) and a memo layout in Report Studio fed by
  the thesis. Acceptance: each suggested exposure names the record link that supports it; the memo keeps numbered sources.

## 7. What the public scan of the screened cohort showed

Public evidence about how the screened people research is thin; none publishes a workflow or a tool stack. The landscape
points to the same needs: line-level citations, a short learning curve, computed (not generated) arithmetic, tracking what
was already read, change alerts on a watched thesis, committee-memo output and normalized public energy data. Workflow
facts would have to come from the people themselves, through the owner's own permitted conversations.

## 8. Against the needs the cohort scan found (7 December 2026, end of day)

No person has done the three jobs in the app or by hand for a measured comparison, so this is not a claim that the app is
faster or better than the screened people. It compares what the app now guarantees with the needs in section 7.

| Need | What the app does now | Evidence | Where a strong practitioner still leads |
| --- | --- | --- | --- |
| Line-level citations | Thesis claims cite numbered collected sources; a claim without a source is refused | `investigationThesis` test, replay spec | Intel Search answers still cite inline `[n]`, not claim-to-source rows |
| No hindsight | Thesis views, Report Studio and Feed, Ask Feed and Intel research stop at a date; later and undated sources are withheld and counted | `researchAsOf` and `investigationThesis` tests | The model's own web search cannot be date-limited; the answer names such sources, it cannot prevent them |
| Computed, not generated, arithmetic | Calculations read only retained values known by the view's date | Hand-worked values in the thesis test | A practitioner's own model of the business; the app computes only what is collected |
| Tracking what was read | "Since you were here", "after this view" sources | Thesis test, replay spec | Not measured with a person |
| Change alerts on a watched thesis | Watches for 30 or 90 days, local checks, no model | `evidenceWatchRuntime` test | Alerts are keyword- and record-based, not judged for importance |
| Duplicate coverage | Duplicates group into one stored story; the story and its other reports travel with Send reporting | `newsHandoffStory` test | Duplicate noise per story is not measured yet |
| Committee-memo output | Decision memo format, fed by the thesis view at its date | `reportAsOf` test | The operator writes or approves the recommendation |
| Normalized public data | Series from Stock Desk closes or an Analytics table keep source and unit | `thesisSeries` test | No wider normalized energy data set |
| Short learning curve | Three actions from the app to the latest view with its sources (1.28 s, fixture) | Replay spec timing | Not measured with a new user |

Next measurement, when the owner chooses: one person does Job A or Job B by hand and in the app, recording time, actions,
later-fact leaks and citation coverage, with the owner's own permitted data.
