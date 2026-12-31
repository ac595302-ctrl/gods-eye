[![Install](tabs/install.svg)](../../INSTALL/README.md) [![Install with an agent](tabs/agent.svg)](../../INSTALL/AGENTS.md) [![Docs (current)](tabs/docs-active.svg)](README.md) [![Gallery](tabs/gallery.svg)](GALLERY.md) [![History](tabs/history.svg)](HISTORY.md) [![Vision](tabs/vision.svg)](VISION.md) [![About me](tabs/about.svg)](ABOUT.md) [![Donations](tabs/donations.svg)](DONATIONS.md)

# How God's Eye works

[Docs](README.md) · [Tour and limits](OVERVIEW.md) · [Desktop builds](DESKTOP_PREVIEW.md) · [Developer guide](../DEVELOPER_GUIDE.md)

This walkthrough covers the Electron desktop app and the development server. A hosted preview can use sample responses in place of the local backend. A working screen there says little about whether a provider, model, saved profile or export works on your computer.

The easiest way to understand the code is to follow one headline. A publisher can update it, two people can share a surname, and a story about Texas can be filed from New York. The app needs to remember which version you read, where each name came from and how the map picked a location.

## From the Launcher to a window

1. [Electron's main process](../../desktop/main.cjs) starts a utility process with its own configuration and data paths. The [desktop build](../../desktop/build.mjs) packages [the boot script](../../desktop/backendBoot.cjs) as `boot.cjs`. That script loads the compiled server.
2. [The server entry point](../../server.ts) imports [application startup](../../src/server/bootstrap/application.ts). It creates the runtime, mounts [feature routes](../../src/server/bootstrap/mountFeatureRoutes.ts) and [serves the UI](../../src/server/bootstrap/serveApplication.ts). Development uses Vite. Desktop builds serve compiled assets.
3. On ordinary desktop startup the window opens `/launcher`. [Launch God's Eye](../../src/pages/Launcher.tsx) navigates to `/`. [The router](../../src/App.tsx) mounts the start screen there and Command Center at `/dashboard`. Opening a development URL directly can skip the launcher.
4. [Route loading](../../src/platform/navigation/routePreloader.ts) and the [window renderer](../../src/components/windows/WindowRenderer.tsx) use the [runtime registry](../../src/platform/featureRuntimeRegistry.ts). [Global Feed](../../src/platform/GlobalFeedTransfer.tsx) also has a transfer path between hosts. Test switching hosts with an article selected.

The [manifest](../../src/platform/featureManifest.ts) distinguishes feature identity, host and visible label. Command Center has feature ID `command-center` and host `dashboard`. Stock Desk has feature ID `market-terminal` and a compatibility host named `alco`. Preserve saved links when changing a label. Check [source ownership](../../src/platform/featureSourceOwners.ts) separately. Opening a window does not grant access to a connected account.

## Follow one report

```mermaid
flowchart TD
  A[Feed item] --> C[Reader]
  A -->|Admission| B[Article and revision]
  B --> D[Source and extraction records]
  D --> E{Eligible for projection?}
  E -->|Yes| F[Objects and relationships]
  E -->|No| G[No new graph record]
  B --> H[Place matching]
  H --> I[World Map situation]
  F --> J[Unified Files]
  F --> K[Neural Map]
  F --> L[Permitted search results]
  L --> M[Intel Search]
```

### 1. Keep the version that supplied the words

The [feed routes](../../src/features/global-feed/server/newsRoutes.ts) can show a headline before it has a graph record. Trace retrieval through the [news service](../../src/features/global-feed/server/ingestion/unifiedNewsService.ts). The [bridge into Memory](../../src/features/global-feed/server/canonical/canonicalNewsBridge.ts) handles admission and the separate step of turning eligible records into objects and links. Check `admitUnifiedNewsArticles` for explicit actions such as Save and `automaticallyProjectUnifiedNewsArticles` for automatic projection.

The article identifies the publication. A revision identifies the edition the app received. When a publisher changes a headline, the app needs the revision to explain which text supported an earlier mention. [Article Reader](../../src/features/article-reader/) handles reading and extraction. If the source supplied only an excerpt, the missing paragraphs remain unknown.

### 2. Decide what a name refers to

The [actor pipeline](../../src/features/global-feed/server/canonical/) separates text mentions, roles and recurring names. The [recurrence check](../../src/features/global-feed/server/canonical/newsActorRecurrence.ts) tests up to four candidate names, limits each indexed lookup to 64 hits and checks source sensitivity, project and dataset scope. A compatible role and at least four distinct normalized titles, counting the incoming headline, can support a provisional match. Conflicting roles for the same span need review. Four refreshes of one headline shouldn't count as four independent stories.

That threshold is one route to identifying a candidate. It doesn't make every matching surname an alias. Check [identity handling](../../src/platform/memory/server/identity/) and the [surname tests](../../tests/newsActorSurname.test.ts) before changing how records merge. When a name is missing, inspect the original wording, then the matching scope and projection status before looking at the graph layout.

### 3. Separate geography from relationships

The [place resolver](../../src/features/world-map/runtime/geographic-data/articlePlaceResolver.ts) returns a [versioned result](../../src/features/world-map/runtime/geographic-data/articlePlace.ts) with status `resolved`, `needs-review` or `unresolved`. A resolved mention records what the article names. It does not automatically locate the event or publisher. [Situation evidence](../../src/features/world-map/server/situationEvidence.ts) gathers material for a saved watch. Check the distinction between an in-area report and related coverage elsewhere. Aircraft positions have a separate [provider and timestamp path](../../src/features/world-map/ui/aircraftFeed.ts). Two markers close together on screen don't establish a relationship.

Neural Map asks a different question. The [client](../../src/application/clients/intelRuntimeClient.ts) requests a graph through `/api/world-memory/graph-v2`. The [route handlers](../../src/features/intel-search/server/runtime/intelRuntimeRoutes.ts) return a bounded selection of starting records, related records and edges. [Graph projection](../../src/features/neural-map/runtime/canonicalGraphProjection.ts) translates that result for display. Check filters, returned counts and the node limit before assuming a record is missing from storage. Turning off Clusters changes the drawing.

### 4. Search without sending the whole library

The [SQLite store](../../src/platform/memory/server/intelRuntimeStore.ts) and [read service](../../src/platform/memory/server/worldMemoryReadService.ts) sit behind the feature views. Follow [read policy](../../src/platform/memory/server/worldMemoryReadPolicySql.ts) when checking access and the [read worker](../../src/platform/memory/server/worldMemoryRead.worker.ts) when tracing a slow query.

Keyword search works without the meaning model. The optional [embedding pipeline](../../src/platform/memory/server/embedding/) has separate steps for model files, local inference, indexing and retrieval. The [embedding routes](../../src/platform/memory/server/embedding/embeddingRoutes.ts) expose status, setup, cancellation and indexing. If a download succeeds but a record never appears, check eligibility and indexing before downloading the model again. The local meaning model retrieves related evidence. It does not write Intel Search answers.

The [research panel](../../src/features/ask-ai/ui/research/ResearchPanel.tsx) sends the question and selected context through the [research gateway](../../src/features/ask-ai/server/research/). Follow the [research service](../../src/features/ask-ai/server/research/researchService.ts) to the selected [Codex](../../src/features/ask-ai/server/research/codexEngine.ts) or [OpenCode](../../src/features/ask-ai/server/research/opencodeEngine.ts) adapter. Check both the provider request and the saved conversation if a turn loses its citations. A local database can still supply context to a remote engine. Inspect the selected engine, attachments and account permissions before sending sensitive material.

## Where features share code

- **Command Center** uses compact widgets. A widget should open its owning feature with the selected record or filter intact. Start at the [feature registry](../../src/platform/featureManifest.ts) when a window opens to the wrong destination.
- **Intel Search, Ask Feed and Ask Map** share the research panel. The calling feature supplies the starting context. For a missing citation, trace the source through the tool response and saved conversation before changing the text renderer.
- **Deep Think** coordinates multiple engine calls in [the host](../../src/features/intel-search/server/deepThink.ts). Check the deadline, cancellation and returned evidence when a run stops early. A diagram of planned roles alone tells you little about which calls completed.
- **Report Studio** can turn a result into a document with a source appendix. When testing an export, open the file and follow the references. Check the printed version as well as the editor.

## What persists

| Data | Where to look |
| --- | --- |
| Local records, relationships and source history | The [workspace store](../../src/platform/workspace/server/workspaceStore.ts) and the active profile's databases. The [data directory](../../src/server/dataDirectory.ts) defaults to `.data/` in development. Electron supplies its own path. |
| Search vectors and downloaded model files | The embedding index and local model cache. These can have different lifetimes from the underlying source. |
| Saved conversations and artifacts | Application storage and, depending on the engine, its own history. Saving a conversation doesn't automatically verify its contents. |
| Browser session state | Separate from server records. Clearing a browser cache won't rebuild the evidence database. |

## Test a change at the boundary it affects

| If you change | Start with | Then check in the desktop app |
| --- | --- | --- |
| Name matching | [Actor projection](../../tests/newsActorProjection.test.ts) and [ambiguous surnames](../../tests/newsActorSurname.test.ts) | Open two people with the same surname and compare their sources. |
| Geographic scope | [Situation evidence](../../tests/situationEvidence.test.ts) | Save a region and check in-area and related counts after a reload. |
| Graph reads | [Graph paging](../../tests/worldMemoryGraphV2.test.ts) and [read policy](../../tests/worldMemoryReadPolicyEnforcement.test.ts) | Compare the same record in Files and a filtered map. |
| Worker or query cost | [Read performance](../../tests/worldMemoryReadPathPerf.test.ts) | Measure first open and repeat opens separately using a disposable profile. |

Follow the [developer standards](../DEVELOPER_GUIDE.md) and see [Contributing](../../CONTRIBUTING.md) for commands. Test with sample data. Keep profile backups, keys and private captures outside the checkout.
