# Predictions and Recommendations — specification

## 1. What a prediction is

A prediction is a model's categorical judgement about one **confirmed entity** and one **resolvable question** with a **horizon**, made from a frozen as-of evidence pack. It is a model claim, not an observation. It is retained in Unified Memory as a typed claim with its full lineage, and it never becomes evidence about the world.

| Term | Meaning |
|---|---|
| Subject | Exactly one confirmed canonical record (person, organisation, instrument, place, event). A name, alias or embedding match is not confirmation. Instruments use the typed instrument key; issuer and instrument stay distinct. |
| Question | A closed categorical question, such as "Will X report Q3 results by 15 November?" with outcomes `yes / no`, or a small declared set. Each outcome has a written resolution criterion and names the kind of source that resolves it. |
| Horizon | The resolution date or window. A question with no checkable resolution is refused at Bind. |
| Cutoff | The known-at time of the pack. For a live prediction it is the moment of the run. |
| Outcome | The recorded resolution, with its resolving source and the time it was learned. |

**MVP scope:** categorical outcomes only. No numeric point forecasts, no probability percentages, no backtests. Confidence is a host-assigned band (§5), not a probability.

## 2. Pipeline

`Bind → Pack → Predict → Critic → bounded Revise → host validate/commit → Recommend → host validate/commit proposals`

| Step | Who | Does | Refuses or stops when |
|---|---|---|---|
| Bind | host | Resolves the subject to one confirmed canonical ID and validates the question, outcomes, criteria and horizon | Subject ambiguous or unconfirmed; horizon missing or past; outcomes not exhaustive |
| Pack | host | `store.freezeEvidencePack({subjectIds:[id], cutoff, question})` (implemented, `a400de12`). Freezes membership, revision hashes, binding times and exclusions | Subject unavailable; more eligible sources than the bound (explicit refusal, never truncation) |
| Predict | model | Chooses one outcome and writes a short argument, citing pack member IDs only | — |
| Critic | model (separate call, same pack) | Lists objections: uncited claims, ignored counter-evidence, outcome-criterion mismatch, thin coverage | — |
| Revise | model | At most **one** revision answering the Critic. No loop | — |
| Validate/commit | host | Checks every citation resolves to a pack member, the outcome is in the declared set, and the pack hash matches. Assigns the confidence band. Commits an **immutable prediction revision** | Any uncited claim or unknown outcome: the run is recorded as rejected with its reason, not dropped |
| Recommend | model | Reads only the committed prediction and the **same** frozen pack. Proposes zero or more actions from the vocabulary | Never reads new evidence |
| Validate/commit | host | Each proposal cites the prediction or pack members, uses an allowed action and targets a confirmed ID. Commits proposals that refer to that exact prediction revision and pack | Invalid proposals are rejected and logged with a reason |

**Zero recommendations is a valid, complete result** when evidence is thin or no action applies. The host records the explanation. No filler to reach a count.

**Model calls:** Predict, Critic, Revise and Recommend are model calls and need the user's authorisation and spending controls. Bind, Pack, both validations, commits, expiry and scoring are host code with no model call. A dry run makes zero model calls; this needs a test of its own (the F-033 precedent).

## 3. Evidence rules

- **The pack decides what the model may cite.** Eligibility is when the app learned each revision and when the subject binding was made, never the reported event time. A future scheduled event known at the cutoff is eligible. A backdated report learned after the cutoff is not, and neither is a source linked to the subject only after the cutoff. Later enrichment never rewrites an old pack; it makes a new one.
- **Current grants govern.** A pack holds references, not copies. Reading a pack rechecks every member. A withdrawn member makes the pack unavailable, and restoring the member brings it back unchanged. A prediction whose pack is unavailable is shown as unavailable, not re-run silently.
- **Previous predictions are not world evidence.** A prediction, recommendation, decision or outcome record never enters a pack as a member supporting a claim about the world. **Resolved** cases may enter only as **labelled comparables**, a separate pack section with coverage shown ("12 resolved comparables, 3 for this subject"). Unresolved predictions never do.
- **Policy floor.** A prediction inherits the policy meet of its pack (sensitivity, model processing, export, expiry). A restricted or model-prohibited member cannot be sent to a cloud model; the run stops at Predict with that reason rather than dropping the member silently.

## 4. Records in Unified Memory

All four are typed canonical records retained through the existing adapter and canonical owner. No separate authoritative store. Edits are append-only revisions that point at what they supersede.

| Record type (to add to `APP_MEMORY_RECORD_TYPES`) | Kind | Holds | Lineage |
|---|---|---|---|
| `prediction` | claim | subject ID, question, outcomes and criteria, horizon, chosen outcome, argument with pack-member citations, Critic objections and the revision's response, confidence band and the host rule that set it, model and effort, pack ID and hash | parents = the pack's record |
| `recommendation` | claim | prediction revision ID, action and target ID, rationale with citations, expected effect, risk, reversibility, band, tripwires, status | parents = prediction revision |
| `decision` | evidence | recommendation ID, accept / reject / edit, time, optional reason | parents = recommendation |
| `outcome` | evidence | prediction ID, resolved outcome, resolving source ID, known-at time, resolver (host rule or operator) | parents = prediction and resolving source |

Assertion status starts at unreviewed model claim and is never raised by the model. When a recommendation's status may be raised is an open question (§8).

## 5. Confidence bands, evaluation and scoring

- **Band** (`low / medium / high`) is set by declared host rules, for example: member count and independent-source count, unresolved Critic objections, comparable coverage. It is displayed as a band, never as a percentage, and its rule is stored with it.
- **Prospective evaluation only.** Predictions are scored after they resolve. No probability or score is ever backfilled from hindsight, and no historical backtest is presented as a track record.
- **Probabilities come later.** Prospective probability cohorts with Brier scoring and held-out validation are a later phase. Thirty categorical outcomes alone do not calibrate a band.
- **Recommendations:** followed-vs-ignored comparisons are observational associations, not causal effects. Every score shows its sample size. Below 30 decided recommendations per category, the score reads "insufficient sample".

## 6. Accept and Reject

In the MVP, Accept and Reject write a `decision` record only. They create no watch, alert, task, message, trade or purchase. Nothing runs outside the app. Later internal actions (watch, alert, task) each need their own authorised capability. An undecided recommendation expires when its prediction resolves or is superseded, and stays visible with a stale label.

## 7. Later: background watches

Not in the MVP. When built: explicitly armed per subject; triggered by coalesced Memory deltas on pack-eligible sources; never triggered by the app's own prediction, recommendation or outcome records (loop-safe); one run per subject per window; cancellable; respects withdrawal; bounded spend and concurrency, with the off switch and limits of the background News extraction rules. At most one high-band recommendation per changed prediction.

## 8. Open questions

1. Default horizon when a question has none (or refuse at Bind — the current default here).
2. Whether background runs may notify or only queue.
3. Whether an edited recommendation counts as followed.
4. The exact band rules, and whether they are tuned once enough outcomes exist.
5. When a recommendation's assertion status may be raised.
6. Which future actions need a second confirmation once execution exists.

## 9. MVP acceptance tests

Each is a named test with isolated data and mocked model transports.

1. Bind refuses an ambiguous subject and a question without a resolution criterion or horizon.
2. Pack: a backdated source and a late identity binding are excluded; a scheduled future event known at the cutoff is included (exists: `asOfEvidencePack`).
3. Validate rejects an uncited claim, a citation outside the pack and an outcome outside the declared set, and records each rejection.
4. Recommend sees only the committed prediction and the same pack (a source added after commit is not visible to it).
5. The zero-recommendation path commits an explanation and no proposals.
6. Accept writes a decision that survives restart and causes no side effect.
7. Resolution expires open recommendations; the outcome record links its resolving source.
8. Withdrawing a pack member makes the prediction unavailable; restoring it brings it back.
9. A prior prediction is never a pack member; a resolved one appears only as a labelled comparable.
10. A dry run makes zero model calls.
11. All four record types are canonical Memory records, retrievable in Unified Files by exact ID.

## 10. Scope (updated 7 November: full scope, no narrowed MVP)

The foundation gates are met in full (ledger: "Full scope closed").

- **Subjects:** one confirmed canonical record per prediction: person, organisation, place, event, or an instrument whose listing is reviewed (`reviewInstrumentListing`). An unresolved provider symbol is not a subject.
- **Evidence:** pack members are canonical sources bound to the subject as of the cutoff, identity included (merges after the cutoff do not contribute). Investigation notes and research analyses are claims, not world evidence; they never enter a pack as members.
- **Pack size:** up to 500 eligible members; a larger subject uses a declared `knownSince` window with its outside count. No truncation.
- **Private inputs:** plugin and mailbox turns enter Memory only by explicit choice under the private policy; a pack takes the policy meet of its members, so a model-prohibited member stops Predict with that reason.
- **Model calls:** Predict, Critic, Revise and Recommend need the user's authorisation and spending limits. Everything else is host code.
- **UI:** Codex builds the first UI; until then the feature is not shown.

## 11. Built end to end

| Part | What it does |
|---|---|
| Model adapter (`askAiPredictionModel.ts`) | Each step is one isolated, tool-free turn on Ask AI's Codex engine (`source-structuring` profile: no tools, no web search, no native agents, no saved session). Model and reasoning level come from the signed-in catalog (no substitution of a missing model). Cancellation is the run's signal; the engine's account-allowance floor applies; token use per step is recorded on the run. Answers are reduced to one JSON object, then validated by the host as before. |
| Cloud permission (`predictionSettings.ts`) | Recorded, revocable: on by default; shown and switchable in Predictions settings. It lets a cloud model read members marked `local_only`. Private members (sensitive or restricted) stay on local models even then; `prohibited` is always refused. The permission used is saved on the prediction. |
| Limits | Daily model-run limit (default 20; Check evidence does not count) and the account-allowance floor (default 15 %). One run at a time. |
| Runs | Background job with real steps (Subject, Evidence, Predict, Critic, Revise, Validate, Save, Recommend, Done), elapsed time and Cancel. |
| Screen | Sidebar Intelligence → Predictions. New prediction: subject search over canonical records, question, 2–8 outcomes with how each is settled, horizon, optional evidence window, the shared model and reasoning picker, Check evidence (no model call) and Predict. A prediction: outcome, band (rule on hover), the argument with numbered citations to the evidence table, critic objections and the revision, recommendations with Accept or Reject (decision only), Record the outcome, the frozen evidence pack. The list marks resolved predictions Correct or Missed. |
| Tests | `predictionsAskAi` (adapter, permission, private sources, limits, jobs, Cancel, reads), `journey-predictions` (browser, real server, fixed test model: seed news → subject → plan → run → cited prediction → critic → Accept → outcome → four canonical records, no external host). |

The fixed test model (`fixturePredictionModel.ts`) is enabled only by the browser-test server and only when the data folder is a temporary one; the installed app never uses it.

## 12. Forecasting refinements (9 November)

Built: stated probabilities per outcome (protocol `shadow-probability-v1`: one value per outcome, adding up to 1, the chosen outcome the most probable; recorded before resolution, never revised after it, shown as not calibrated); multi-outcome Brier score on resolution, against the uniform-guess baseline; track record with sample sizes and an insufficient-sample label below 30 resolved; new evidence since a prediction (read-only count, no pack written); Update as a linked new version (the earlier version is kept, its open suggestions expire, resolving scores every version); outcome recording from any live Memory source; Predict from Unified Files records; lost-run and stale-list fixes; two-column view. This replaces §5's "probabilities come later" with prospective, recorded, uncalibrated probabilities; calibration claims still need 30 or more resolved predictions.

## 13. Wider questions, combined forecasts and attention (9 November, second batch)

- **Several subjects.** `relatedSubjectIds` (up to 3 more) bind exactly like `subjectId`. One pack covers all subjects; a source bound to two subjects is one member (`uniqueMembers`). Updates must keep the same subject set.
- **Forms.** `form` is `categorical`, `numeric_range` or `date_range`. Ranges are built by the client into declared, gap-free outcomes (`questionForms.ts`); the engine still sees a closed outcome set, so validation and Brier scoring are unchanged.
- **Combined forecast.** Setting `forecast.samples` 1 (default) or 3. Protocol `mean-of-samples-v1`: each sample is validated; invalid ones are excluded and counted; Critic and Revise work on the sample nearest the mean; committed probabilities = mean of the revised sample and the other valid samples; if the revised outcome is not the combined favourite the run is rejected. All samples are recorded on the prediction (`ensemble`).
- **Base rate.** Resolved predictions with the same outcome-ID set, one per question, given to the model as labelled context (never evidence) when n ≥ 5, and recorded on the prediction.
- **Attention.** `GET /api/predictions/attention`: latest unresolved committed forecasts that are due, have new evidence, or have a possible tripwire match (word overlap on new source titles). No model call and no write.
- **Hand-offs.** One `PredictButton` for record hosts (Unified Files, Neural Map). To report opens Report Studio with `predictionReportContext` attached; no run starts.
