# Unified Memory hierarchy contract (sub-entities), 27 Nov 2026

**Status:** contract, version `memory-hierarchy-v1`. Branch `claude/memory-hierarchy` (based on
`claude/foundation-closeout` a5ac5a3b). Code lands in the same branch; the report
`gods-eye-worktrees/out/memory-hierarchy/REPORT.md` says which parts are built and qualified. A clause in this
document is a requirement, not proof that the code does it.

## 1. The rule in one paragraph

A sub-entity is its own canonical record. Texas is not the United States; a subsidiary is not its parent; a
battle is not its war. A typed hierarchy relation joins the child to the parent. The relation is directed
(child → parent), attributed to a source, bounded in time and reviewable. It is never a merge, never an alias
and never a name match. Data attaches to the record it describes. A read that wants "everything under Texas"
asks for descendants explicitly and gets each result labelled with how it is under Texas.

## 2. Storage: the existing relations owner, plus one derived index

| What | Where | Kind |
| --- | --- | --- |
| Hierarchy edges | `intel_world_memory_relations` (existing owner) | canonical |
| Edge sources | `intel_world_memory_relation_sources` (existing) | canonical |
| Validity window and scheme | new columns on `intel_world_memory_relations`: `valid_from`, `valid_to`, `hierarchy_scheme` (intel runtime migration 68, additive) | canonical |
| Ancestor/descendant closure | `intel_world_memory_hierarchy_closure` | derived, rebuildable |
| Closure work queue | `intel_world_memory_hierarchy_dirty` (filled by SQLite triggers) | derived, rebuildable |
| Closure state | `intel_world_memory_hierarchy_state` (one row per family: built-at epoch, row count, status) | derived |

No other store holds hierarchy facts. Feature caches (map tiles, Neural Map layouts) may cache a hierarchy read
under its `hierarchyEpoch`; they are not owners.

Code owner: `src/platform/memory/server/hierarchy/` (write, closure, read, roll-up, admission linker). Shared
types and the scheme registry: `src/shared/memoryHierarchy.ts` (no server imports, so UI code can use it).
Relation ontology entries: `src/features/unified-memory/runtime/worldMemoryRelationOntology.ts`.

## 3. Relation types and schemes

Every hierarchy edge is stored with `source_object_id` = **child** and `target_object_id` = **parent**
("Texas `part_of` United States"). The relation type says what the link means. The **scheme** says which
hierarchy the link belongs to, and the scheme decides the parent rule and whether roll-up is allowed. The
**family** groups schemes that compose into one closure (so "everything under Texas" walks administrative
divisions and physical placement together, but never alliances).

| Relation type | Scheme | Typical child → parent | Parents per child (at one time, per scheme) | Partition (roll-up of additive measures) | Family |
| --- | --- | --- | --- | --- | --- |
| `part_of` | `admin` | state → country; county → state; city → state; neighbourhood → city | one | yes, with declared coverage | `place` |
| `located_within` | `placement` | city → each county it overlaps; base, plant, port, station, facility → place | many | no | `place` |
| `part_of` | `organization` | ministry → government; agency → ministry; division, brand, facility → company | one | yes, with declared coverage | `organization` |
| `subsidiary_of` | `corporate_control` | subsidiary → controlling parent (consolidation) | many (joint ventures), each with `ownershipShare` when sourced | no automatic sum; consolidation is a source fact | `organization` |
| `part_of` | `military_command` | unit → brigade → division → corps → command (administrative chain) | one | yes, with declared coverage (counts, strength) | `organization` |
| `part_of` | `military_operational` | unit → operational command it is attached to | one | no | `military_operational` |
| `part_of` | `infrastructure` | segment → line/route → network; stop → line; unit → plant → grid; terminal → port | one | yes, with declared coverage (capacity, length) | `infrastructure` |
| `part_of` | `event` | battle → campaign → war; constituency result → election; aftershock → earthquake | one | yes, with declared coverage (casualties, votes) | `event` |
| `part_of` | `document` | section → report; chapter → book | one | no (text) | `document` |
| `part_of` | `dataset` | indicator → table → dataset | one | no | `document` |
| `part_of` | `construct` | part → assembly → construct → scene (Node Engine) | one | no | `construct` |
| `member_of` | `grouping` | country → alliance, economic zone, continent, UN region; county → metro area | many | **never** (groupings overlap) | `grouping` |
| `member_of` | `index_membership` | instrument → index, with `weight` when sourced | many | never | `grouping` |
| `classified_under` | `topic_taxonomy:<system>` | sub-topic → topic in a cited external taxonomy (the app's own topic registry is not copied here, see rule 8) | one per taxonomy | counts only | `classification` |
| `classified_under` | `industry_classification` | company → industry → sector (one classification system per scheme value suffix, e.g. `industry_classification:naics`) | one per system | counts only unless declared | `classification` |
| `issued_by` (existing) | `instrument_issuer` | instrument → issuer | one | no | `instrument` |

Rules that apply to every scheme:

1. **Acyclic per family.** A link that would make a record its own ancestor in the same family is refused
   (`409 hierarchy_cycle`) and names the path. Different families may disagree (an org can be `member_of` a
   grouping that is `part_of` nothing).
2. **Single parent per scheme at one time.** For schemes marked "one", a child has at most one *accepted*
   parent in that scheme for any instant. A second sourced claim for an overlapping window is refused unless the
   writer marks it `epistemicStatus: 'disputed'`. The admission linker does this automatically and records
   `competingParentRelationId`. Disputed edges are kept, shown in the inspector, and left out of the closure
   unless a read asks for `includeDisputed`. Example: two sources assigning one territory to two countries.
3. **Validity windows.** `valid_from` (inclusive) and `valid_to` (exclusive) are ISO dates or date-times; `NULL`
   means "not stated" (unbounded on that side). `metadata.validityPrecision` is `day | month | year | unknown`.
   A border change, a sale of a subsidiary or a unit transfer closes the old edge (`valid_to`) and opens a new
   one; it never edits the old edge into the new parent. Two windows for the same child, parent and scheme are
   two relations (the relation key includes scheme and `valid_from`).
4. **Source attribution.** An edge needs an origin source (registry record, cited article, provider payload,
   seed dataset) or an operator decision (`status: 'verified'`, `metadata.basis: 'operator'`). Withdrawing the
   last supporting source removes the edge through the existing relation-evidence path; restoring the source
   restores it. The closure follows both.
5. **Review state.** Existing columns carry it: `status` (`draft | verified | rejected`), `epistemic_status`
   (`observed | asserted | disputed | superseded | …`), `quarantine_status`. Rejected, quarantined, superseded
   and deleted edges never enter the closure.
6. **Endpoints.** Both endpoints must be live records. Endpoint kinds are checked per scheme: `admin` and
   `placement` parents are places (`kind = 'location'`, or `entity` with a place subtype); `organization`,
   `corporate_control` and `military_*` link organisations; `event` links events; `instrument_issuer` keeps the
   existing instrument/issuer distinction (an instrument is never `part_of` its issuer).
7. **Levels.** `metadata.level` names the child's level in its scheme (`admin`: `country`, `region` (state,
   province), `district` (county), `locality` (city, town), `sublocality` (neighbourhood); military: `command`,
   `corps`, `division`, `brigade`, `unit`, …). A level is descriptive: depth in the closure is computed, not
   trusted from the level.
8. **Existing owners stay owners.** The app's topic vocabulary (`ARTICLE_TOPIC_REGISTRY` in
   `canonicalArticleTopics.ts`, with `parentIds`) already defines topic → sub-topic, and topic discovery already
   walks it (`topicDescendants`). That registry remains the authority; it is not projected into edges. The
   instrument/issuer link stays `issued_by`; Stock Desk's existing scheme-less `issued_by` rows are read as issuer
   links without a migration. Node Engine assemblies and parts inside one saved construct stay in its payload.

## 4. Identity rules (from "Entity identity continuity")

- A hierarchy link never merges, redirects or aliases. Merging two records re-points their edges through the
  existing merge path; the closure is rebuilt for both.
- A name is never evidence of a parent. "Georgia" (country) and "Georgia" (US state) are two records; "Paris,
  Texas" is a different record from Paris, France. A parent link comes only from (a) a structured registry record
  with stable identifiers (GeoNames ID and admin code, ISO 3166-2 code from a cited list, LEI relationship
  record, the Node Engine's own construct IDs), (b) a source-located assertion with an evidence span ("Austin,
  the capital of Texas" → candidate, reviewable), or (c) an operator decision.
- Unknown hierarchy stays unresolved: the child is admitted with no parent edge. Nothing is guessed to "complete"
  a tree.
- One country is one record, whichever registry admits it first (27 Nov 2026, `src/shared/countryIdentity.ts`).
  Its canonical key is its ISO 3166-1 alpha-3 code (`registry:iso3166_1_alpha3:USA`). A user-assigned code the
  registries share (Kosovo, XKX) has one shared key (`registry:country_user_assigned:XKX`), never presented as ISO.
  Only a country with no code at all keeps its registry's key (the World Bank's Channel Islands,
  `registry:worldbank:CHI`). Registry IDs (GeoNames ID, World Bank code) are identifiers on that record, and a claim
  by GeoNames ID resolves to it. The GeoNames name is the label; another registry's name is kept as an alias.
  Regions, cities and other places keep their registry keys (`registry:geonames:<id>`).
  `tests/countryIdentityAcrossProducers.test.ts` runs the World Bank list and the GeoNames importer in both orders.

## 5. Derived closure index

**Owner:** `src/platform/memory/server/hierarchy/hierarchyClosure.ts`. **Purpose:** answer ancestors /
descendants / "is X under Y" without walking edges at read time.

```sql
intel_world_memory_hierarchy_closure(
  family TEXT, ancestor_id TEXT, descendant_id TEXT, depth INTEGER,   -- depth >= 1; self is implicit
  schemes TEXT,               -- sorted '+'-joined schemes used on the path, e.g. 'admin' or 'admin+placement'
  valid_from TEXT, valid_to TEXT,  -- intersection of the path's edge windows ('' = unbounded)
  PRIMARY KEY (family, ancestor_id, descendant_id, schemes, valid_from, valid_to))
-- plus index (family, descendant_id) for ancestor reads
```

- **Rows:** one row per distinct (path schemes, validity window) between a pair, keeping the shortest depth. A
  read "as of T" keeps rows whose window covers T; the default is "now".
- **Inputs:** only live, accepted hierarchy edges (not deleted, rejected, quarantined, superseded or disputed)
  between live endpoints, with a registered scheme whose relation type matches. A relation named `part_of` without
  a scheme (for example a model-labelled connection) is not a hierarchy edge. A read with `includeDisputed` uses
  the recursive walk and labels disputed matches. Closure paths never mix families.
- **Invalidation:** SQLite triggers on `intel_world_memory_relations` (insert, delete, update of endpoints,
  type, scheme, validity, status, epistemic state, quarantine, `deleted_at`) and on
  `intel_world_memory_objects` (update of `deleted_at`, `quarantine_status`) insert the affected child into
  `intel_world_memory_hierarchy_dirty`. Every writer path — store methods, merges, splits, withdrawal,
  migrations, direct SQL — is covered because the trigger, not the caller, records the change.
- **Incremental update:** for each dirty record X, remove the closure rows whose descendant is X or one of X's
  descendants, then recompute those descendants' ancestor rows from their direct parents in topological order.
  The writer API runs this in the same transaction as its write.
- **Bounds:** maximum depth 16; maximum 20 000 closure records per incremental step. A write that would touch
  more never rebuilds inside its own transaction: the index is marked `stale`, reads use the labelled walk, and a
  background rebuild runs in transactions of 1 000 records with a yield between them (status `building`); changes
  made meanwhile are queued and applied at the end. A missing or other-version index on a store with more than
  5 000 hierarchy edges is rebuilt the same way at start-up. Total budget 2 000 000 rows (above it the index is
  `over_budget` and reads use the walk). Paths per pair are bounded by distinct scheme/window combinations.
- **Measured (synthetic, isolated, 27 Nov 2026):** 204 250 places, 400 000 edges, 920 000 closure rows, 440 MB
  store. Labelled descendants of a country (816): 2.7–4.4 ms median; of a region (50): 0.3 ms; ancestors of a
  city: 0.1 ms; scope expansion of a country: 0.9–1.6 ms; the fallback walk for the same country: 100–165 ms.
  Incremental: moving a region with 51 records below it 66–202 ms, adding a city 0.3–0.5 ms. Whole rebuild in one
  transaction 39–47 s; sliced rebuild 34.5 s in 205 slices, longest slice 38 ms (planning step not timed
  separately). Script: `gods-eye-worktrees/out/memory-hierarchy/measureHierarchyScale.mts`.
- **Reads while stale:** if the queue is not empty or the index is not `ready`, a writable connection applies a
  small queue first; otherwise reads use a bounded walk over `intel_world_memory_relations` (same rules, one family
  per path, same result shape) labelled `closure: 'recursive_fallback'`. Read-only worker connections never write
  the index.
- **Rebuild and recovery:** `rebuildHierarchyClosure()` recreates the index from edges. A whole-database backup
  copies the index with the edges, but it stays derived: on open, a missing state row, a state row from another
  contract version or a pending queue triggers a refresh or rebuild. Records on or below a cycle that a non-writer
  path created (for example a merge) get no rows and are listed in the state detail; nothing loops.
- **Epoch:** `hierarchyEpoch` = the existing monotonic graph revision at build time; consumers key caches on it.

## 6. Roll-up and drill-down semantics

1. **An observation attaches to the record it describes.** United States GDP is an observation of the United
   States record; Texas GDP is an observation of the Texas record. A Texas article does not become a United States
   article, and a United States figure is never copied to Texas.
2. **Every value says its level.** Reads that include descendants return each value with
   `describes: {objectId, label, level}` and `scopeMatch: {via: 'self' | 'descendant', depth, schemes,
   ancestorId}`.
3. **Measure kinds.** A measure declares `aggregation`: `additive` (counts, amounts, population, casualties,
   capacity), `semi_additive` (stocks such as debt or inventory: additive across children for the same instant,
   never over time), or `non_additive` (ratios, rates, percentages, averages, indexes, prices, per-capita
   values, medians). Undeclared measures are `non_additive`.
4. **Roll-up rule.** A derived parent total may be computed only when all of these hold: the scheme is a
   partition; the parent has a declared coverage statement (`metadata.hierarchyCoverage[scheme]` =
   `{childLevel, complete: true, asOf, sourceId}` from a cited source); every covered child has a value for the
   same measure, unit, period and currency; the measure is `additive` (or `semi_additive` at one instant).
   Otherwise the result is `status: 'incomplete'` with the missing children listed, or `not_additive`. Groupings
   (`member_of`) and multi-parent placement are never summed, so overlapping groupings never double count.
5. **A roll-up is derived, not observed.** It is returned as `kind: 'derived_rollup'` with its inputs, and is
   never written back over the parent's own observation. When the parent has its own sourced value, both are
   shown; a difference is information (coverage, definitions, revisions), not an error to hide.
6. **Drill-down.** `children(parentId, {scheme, level, asOf})` lists direct children; descendants come from the
   closure. Scope reads include descendants only through an explicit option:
   `scope: {objectId, includeDescendants?: {families?, schemes?, maxDepth?, asOf?, includeDisputed?}}`.
   Without the option a scope is the record alone. With several families and `composeFamilies: true`, a scope also
   expands each member in the other families (a metro area's member counties, then the cities within them); each
   match lists the schemes of its path.

## 7. Admission linking

`linkAdmittedHierarchy` (in `hierarchy/admissionLinker.ts`) runs after a producer admits places or
organisations with a cited hierarchy claim:

- Input: child record ID, parent reference (record ID, or a registry identifier such as
  `{namespace: 'geonames', id: '4736286'}`), scheme, source ID, evidence, validity.
- The parent is resolved by identifier only. If no record carries that identifier, the claim is retained as an
  unresolved candidate on the child (`metadata.hierarchyCandidates`), not as a guessed edge.
- Conflicts follow rule 3.2 (disputed edge with `competingParentRelationId`); cycles are refused and logged in
  the result.
- The seed importer (section 9) and the GeoNames city resolver are the first producers; News extraction
  qualifies through the same function with evidence spans.

### 7a. Names in the news: `refers_to` (28 Nov 2026)

A curated news place topic ("Tehran", `upstream:location:canonical-news-concept:tehran`) is its own record; the registry
place it names is another. A reviewed table (`src/shared/placeConceptRegistry.ts`) joins them by stable identifier (ISO
alpha-3 or GeoNames ID), never by name, with a `refers_to` link (topic → place) under the table's own source record. It is
an identity link, not a hierarchy edge and not a merge. `readRecordsInHierarchyScope` follows one **verified**
`refers_to` hop: records linked to the topic count for the place, each link labelled `through` the topic. Draft
`refers_to` proposals (for example a future exact-name match) do not carry records until reviewed. A link rejected or
archived on review is never rewritten by the table's linker.

### 7b. The primary place named by a News revision (28 Dec 2026)

The existing F-008 resolver records one source-supported mention with exact quotation offsets. City points can
supply GeoNames district and regional parents where available, then a country by registry key. Countries and
approximate frames keep their review status and region precision. Unsupported parents remain absent. These
references establish neither a verified event location nor where a person lives. A publication can change
location as its reporting changes while the people it mentions retain their identities. No verified hierarchy
link, registry record or person association is created by this projection.

Schema 81 adds the rebuildable `intel_news_place_index` lookup. A background page writes up to four rows per
revision in the same transaction as its derived metadata. The local resolver checks evidence against the input
revision. The original News observation, identity, text, source and review history remain unchanged. Migration
does no profile scan. The existing versioned sweep resumes in storage order, yields to foreground work, pauses
for low disk space and revisits partial index rows. Older resolver results remain unavailable until recomputed.

Unified Files, Neural Map and research can search admitted publications by geographic scope. `place:Cuba`
includes named descendants. `place-exact:Cuba` requires the country itself as the primary mention. Labels can
have namesakes, so use `place:Cartagena, Colombia` to require an enclosing label or
`place:registry:geonames:3687238` for a single identity. `text:` retains literal text matching. Feed references
are checked against the current News revision and its source policy. The catalog applies its existing source,
review and provenance rules. Stored place keys never grant permission to read an article.

See [gazetteer coverage and attribution](../src/features/world-map/runtime/geographic-data/gazetteer/PROVENANCE.md)
and the isolated upgrade, withdrawal and resolution fixtures in `tests/reportedPlaceIndex.test.ts` and
`tests/reportedPlacePaths.test.ts`.

## 8. Consumer read paths

The server read API (`/api/world-memory/hierarchy/...`) and `src/shared/memoryHierarchy.ts` types serve every
consumer. Planned disposition (the report records the delivered state per surface):

| Surface | Use | Planned |
| --- | --- | --- |
| Library inspector | Parent(s) with scheme, validity and source; children count and first page | server read + inspector section |
| Neural Map | Collapse/expand children; cluster by parent | server read (children, ancestors per node page); UI first pass is Codex-owned (UI directive) |
| World Map | Drill-down by level; level per zoom | `children`/`descendants` by `level`; World Map session builds its world model on this |
| Global Feed | Place filter with or without descendants | scope expansion helper → existing place filter |
| Intel Search, Investigations | Scope with descendants | scope expansion in retrieval, results labelled |
| Stock Desk | Issuer, subsidiaries and their instruments | `organization` descendants + one `issued_by` hop |
| Node Engine constructs | scene → construct → assembly → part | maps onto `part_of`/`construct`; assemblies inside one saved construct stay in its payload until saved as their own records |
| Analytics, Reports | Roll-up with declared coverage | roll-up read |

## 9. Seed data

The app fetches GeoNames `countryInfo.txt`, `admin1CodesASCII.txt`,
`admin2Codes.txt`, `cities500.zip` and `hierarchy.zip` (CC BY 4.0) into its dataset store and admits them through
`hierarchy/geonamesSeed.ts` (World Map intake, `features/world-map/server/datasets/geonamesIntake.ts`):

- every country (ISO key), first-level division (`region`) and second-level division (`district`), each its own record;
- populated places (`locality`) of 15,000 people or more, and every national or first-level capital (35,364 of
  237,408). Measured on a copy of the operator profile: about 5 KB per place with one parent link, so all places would
  add about 1.4 GB. The others stay in the retained file and are admitted when something refers to them.
- Parents from the registry's codes only: region `part_of` country, district `part_of` region, place `part_of` region,
  place `located_within` the district its point lies in (placement: a city can spread over several districts). A
  missing or unknown first-level code places the record within its country.
- Slices follow a 40 ms target (`platform/memory/server/sliceSizer.ts`); a stopped import continues where it stopped,
  and an unchanged place (`metadata.registryFingerprint`) is not written again. A deleted place is not brought back.

## 10. Versioning

`memory-hierarchy-v1`. A new scheme is added to the registry with its rules and tests; a change to an existing
scheme's parent rule or partition flag is a new contract version with a migration note. Unknown schemes in stored
rows are kept and shown, never dropped, and stay out of the closure until registered.
