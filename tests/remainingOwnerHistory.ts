// Follow-up review of moved modules. Each path lists every subsequent
// commit, newest first, ending at the exact input to its earlier proof.
// Never derive these lists from HEAD at test time. A future edit (including
// a revert) requires review before the original migration can be replayed.
export const reviewedOwnerHistory: Readonly<Record<string, readonly string[]>> = {
  // 82–84 add identifier receipts, editor invalidation and notebook scope lookup. worldMemoryMigrations, entityEditing, notepadRetention.
  'src/platform/memory/server/intelRuntimeMigrations.ts': [
    '8bae3cf70b25059659e80d7bb3543865e60942e9',
    '831f344dfe1aa21ba090086498b1261a09f2cde2',
    '0836cb713c09ef43b1a9ae8c0ec09570abeb866a',
    'c266a823ccf1aed7c461137f2fb37aecae7ed9a5',
  ],
  // Operator-only reads, edition checks, scoped export and snapshot routes. canonicalLibraryRoutes, reportStudioReadBack, echoMemoCanonicalReopen, lensAuthorityRoutes.
  'src/features/intel-search/server/runtime/intelRuntimeRoutes.ts': [
    // Combine exact catalog and source-data gates only for a restored view. worldViewCurrentRead, canonicalLibraryRoutes, stockListsMemory.
    '50d0666251b0c59717e71579ff7254bc2a52a08e',
    'b2f152bd343f8fa29c3b681ef1827ca7f9650793',
    '7620bb2e072e41ca870c0bf8346b89797a6a08a8',
    '0f887d836a34dfc12877a78ca8e35870e9eb40a4',
    '0099c022431023550d8b7d2d6a22314e6bbd0108',
    'c50ed8a748ff57dfd685829bb19b3e472ddc7928',
    '8bae3cf70b25059659e80d7bb3543865e60942e9',
    '26c4d653e942f6410d23457e215394921bc876b1',
    '0884c28025e9bdcec619134294f196b3a987352f',
    '96b37c47d4f6f61ee20f624d26406548439d134d',
    '8e09f556d06b40fea07c5f01281b61162765e7e9',
    '5ba01e81405b3ddef80ceb0f4bcfb661f61fc8c0',
    '831f344dfe1aa21ba090086498b1261a09f2cde2',
    '57b33bd8d5352a819abcb2d332cf66d375f1c578',
    'b6cdd480a51a37ac0805e33fd6f9fc9684946725',
    'c266a823ccf1aed7c461137f2fb37aecae7ed9a5',
  ],
  // Capture ownership, bounded parent reads, private archives, projections and restore. entityIdentityAdmission, legacyDossierArchiveOwner, fileTrash, stockSnapshotHeads, sportsSectionLifecycle.
  'src/platform/memory/server/intelRuntimeStore.ts': [
    'b2f152bd343f8fa29c3b681ef1827ca7f9650793',
    '58e13709760a27c060c42c4c9e3524b1999912d3',
    '7620bb2e072e41ca870c0bf8346b89797a6a08a8',
    '0d47356394eec73fb41a4b638ba31f6b4579eb7f',
    '8c9b146b334d904c9242098751159510729cc5e5',
    'f56149e804c6fc0e5d99b482d5ebabcf9f381f91',
    '0f887d836a34dfc12877a78ca8e35870e9eb40a4',
    '0099c022431023550d8b7d2d6a22314e6bbd0108',
    '8bae3cf70b25059659e80d7bb3543865e60942e9',
    '26c4d653e942f6410d23457e215394921bc876b1',
    '0884c28025e9bdcec619134294f196b3a987352f',
    '96b37c47d4f6f61ee20f624d26406548439d134d',
    'd1b251293bfd67e6667e450774de12648aed837a',
    '40c78dafac718308fd824a7f8409307fd76c3e3b',
    '25f5f9a0bc9df78c01e4100914c81a2514731fa7',
    'b60698d0964afc01c7aebd5bb5d1f1e5ceb818c6',
    '5ccb1ea3ce3a9d1d58b8bccc1d52c9eeb79c480c',
    'bfc2818471b3772073c166bda9e0f4d2bf9e703c',
    '8e09f556d06b40fea07c5f01281b61162765e7e9',
    '831f344dfe1aa21ba090086498b1261a09f2cde2',
    '0836cb713c09ef43b1a9ae8c0ec09570abeb866a',
    'a41dfcfd02490cfd4c6e4601ff39878e979c89a8',
    'ab2daec60d08dace39306de0782b11ed601db53e',
    'dcf4cb15347a4e17c8df0c9e6cd902902107aad6',
    '9098fd0226e9c9afb8abd9e9e01cfeffd496095f',
    '4547ed0868a1ee7e76e3e3d4513719356ad54382',
    '519f5f8e8a63a86840b93b8c341daaa7bd3f453c',
    '57b33bd8d5352a819abcb2d332cf66d375f1c578',
    '95b12b7dbbe2b6de12995532c39f56db2379a308',
    'e933f1a051b62ef1e641681098cf2716878636fc',
    'a188ebc74fc42ebe1b22fb6c3951d4ecc4513320',
  ],
  // An existing-only read must never initialize a missing vault. universalHandoff.
  'src/platform/workspace/server/workspaceStore.ts': [
    'd66fa320af91af59bf9e12e679a50a63a28f4508',
    '5ba01e81405b3ddef80ceb0f4bcfb661f61fc8c0',
    'eddb0e9b38dbc5dfa52d5b0594cd8d61579f0052',
  ],
  // Use the same edge projection for incident links, including revision and validity. entityEditing, universalHandoff.
  'src/platform/memory/server/worldMemoryGraphV2.ts': [
    '0286d8604a9c0c103c0db6ab77707d546c589599',
    'c266a823ccf1aed7c461137f2fb37aecae7ed9a5',
  ],
  // Typed graph, evidence and Desk reads run on the reader. sportsGraphSelection, deskOwnerWitness, situationEvidence.
  'src/platform/memory/server/worldMemoryRead.worker.ts': [
    'b60698d0964afc01c7aebd5bb5d1f1e5ceb818c6',
    '5ccb1ea3ce3a9d1d58b8bccc1d52c9eeb79c480c',
    'bfc2818471b3772073c166bda9e0f4d2bf9e703c',
    '7042e39029d39b0ff638548f61a8dba95971b902',
    '95b12b7dbbe2b6de12995532c39f56db2379a308',
    'c266a823ccf1aed7c461137f2fb37aecae7ed9a5',
  ],
  // Bounded ancestry, live membership and receiver checks. memoryModelUsePolicy, predictionPriceReceipts, deskDocumentAuthority.
  'src/platform/memory/server/worldMemoryReadPolicySql.ts': [
    '0d47356394eec73fb41a4b638ba31f6b4579eb7f',
    '40c78dafac718308fd824a7f8409307fd76c3e3b',
    '25f5f9a0bc9df78c01e4100914c81a2514731fa7',
    'c266a823ccf1aed7c461137f2fb37aecae7ed9a5',
  ],
  // Isolate graph reads and warmups, drain superseded editions. worldMemoryCatalogWarmup, worldMapEditionDrain, memoryGrowth.
  'src/platform/memory/server/worldMemoryReadService.ts': [
    // Reopen on an available reader under contention. worldMemoryRestoredView, worldMemoryReadService.
    '50d0666251b0c59717e71579ff7254bc2a52a08e',
    '45baaae5ecd1a35db83d0f414b22c5a2b07963d6',
    'bbf864f7396730ae18a348ea6923ab3a47fe25d5',
    'b60698d0964afc01c7aebd5bb5d1f1e5ceb818c6',
    '5ccb1ea3ce3a9d1d58b8bccc1d52c9eeb79c480c',
    'bfc2818471b3772073c166bda9e0f4d2bf9e703c',
    '7042e39029d39b0ff638548f61a8dba95971b902',
    '95b12b7dbbe2b6de12995532c39f56db2379a308',
    'b6cdd480a51a37ac0805e33fd6f9fc9684946725',
    'c266a823ccf1aed7c461137f2fb37aecae7ed9a5',
  ],
  // Preserve Reader ownership through model requests. aiProviderRoutesExtractionHttp, readerExactCitationOwner.
  'src/platform/ai/runtime/aiProvider.ts': [
    '99f2036bf990b99798e35904824c66cf7e559956',
    '70315d273d0f09bbcd11ad141b037e3fadcf07bb',
  ],
  // Keep the provider observation time. sportsHeadlines, sportsObservations.
  'src/features/global-feed/runtime/for-you/forYouFeed.ts': [
    '2cdb08a3c0bbe464fce3f21f58fc8aff43a332e9',
    '4752a15a6df6f1c4b40ef726671d34c0e4cdcdc8',
  ],
  // Canonical URL identity and ordered paging of the loaded pool. externalAppsWireLayout.
  'src/features/global-feed/runtime/for-you/globalFeedWire.ts': [
    '166d5c277928207c5e5638501ad872995066b3d4',
    '5e3d66bc64ed236f0b02c5eb0dcba7d005018d9f',
  ],
  // Reject private mail from pending storage and drop legacy entries. gmailSourceHandoff.
  'src/features/intel-search/runtime/execution/intelPendingContext.ts': [
    '9a5b972f95e5b1f4f2426329399327e3b3deef11',
    '914f154634069da0e594b1548ddd26c531a6a636',
  ],
  // Forward cancellation to saved analysis reads. intelMemoryAccess, memoryModelUsePolicy.
  'src/application/clients/intelRuntimeClient.ts': [
    '40c78dafac718308fd824a7f8409307fd76c3e3b',
    'c266a823ccf1aed7c461137f2fb37aecae7ed9a5',
  ],
  // Keep Gmail out of public search handoffs. gmailSourceHandoff, intelHandoff.
  'src/features/intel-search/runtime/execution/intelSearchBridge.ts': [
    '9a5b972f95e5b1f4f2426329399327e3b3deef11',
    '66d883ff170a3bfd59aebef59851c428d0be20cc',
  ],
  // Only located results and explicit in-range pins enter a layer. worldMapNewsIdentity.
  'src/features/world-map/runtime/geographic-data/newsGeoExtraction.ts': [
    'e179a465ee477ea1b1dcc69ddab6f5efe6a35a29',
    'b2f26fa791d91c2cb43ff84a73f0e549139f4757',
  ],
  // Require canonical article and edition for retained summaries. newsSummaryMemoryBounds.
  'src/features/global-feed/runtime/sources-review/newsSummaryMemory.ts': [
    'fcce37f31ec48d079d5dbfbaabe604d5fefe29d5',
    'd41bd4d78a0d6c601886b24d438c6d01901bca61',
  ],
  // Retain account and source on mail navigation. hubMail.
  'src/platform/notifications/notificationActions.ts': [
    '1baa9573523800e5599ebbc970b46ec3b1f3a23e',
    'eddb0e9b38dbc5dfa52d5b0594cd8d61579f0052',
  ],
  // Verify mailbox identity and prevent pending private context. gmailSourceHandoff, readerCanonicalAuthority.
  'src/features/article-reader/runtime/readerIntelService.ts': [
    '9a5b972f95e5b1f4f2426329399327e3b3deef11',
    'eddb0e9b38dbc5dfa52d5b0594cd8d61579f0052',
  ],
  // Separate usage signals from the window shell. catalogComposition and the production closure check.
  'src/platform/navigation/routePreloader.ts': [
    'a4b2d466be33f2d82c7a0b0b18b275bfb8a3e778',
    'eddb0e9b38dbc5dfa52d5b0594cd8d61579f0052',
  ],
  // Validate league, section, date and observation provenance. sportsRuntimeResources, sportsAcquisition, sportsObservations.
  'src/features/global-feed/runtime/sports/sportsApi.ts': [
    '2cdb08a3c0bbe464fce3f21f58fc8aff43a332e9',
    'a41dfcfd02490cfd4c6e4601ff39878e979c89a8',
    '16d1f5f70598bf89ea0d1b28028db120d36fa7c0',
    '54b0821f710e252eecc246b07ce1b839703e2f57',
    'eddb0e9b38dbc5dfa52d5b0594cd8d61579f0052',
  ],
  // Confirm file receipts and carry the memo restore pin. fileCaptureProof, echoMemoLifecycle.
  'src/features/unified-memory/runtime/worldMemoryClient.ts': [
    '0884c28025e9bdcec619134294f196b3a987352f',
    '96b37c47d4f6f61ee20f624d26406548439d134d',
    'c266a823ccf1aed7c461137f2fb37aecae7ed9a5',
  ],
  // Preserve selected titles and verify derived policy expiry. libraryMigrationPolicy, reportStudioMemory, legacyDossierArchiveOwner.
  'src/features/unified-memory/runtime/worldMemoryEngine.ts': [
    '0f887d836a34dfc12877a78ca8e35870e9eb40a4',
    '0099c022431023550d8b7d2d6a22314e6bbd0108',
    '96b37c47d4f6f61ee20f624d26406548439d134d',
    'eddb0e9b38dbc5dfa52d5b0594cd8d61579f0052',
  ],
  // Share invalidation, keep file envelopes intact and forward memo pins. memoryDeliveryLifecycle, fileCaptureProof, echoMemoLifecycle.
  'src/features/unified-memory/runtime/worldMemoryIngestBridge.ts': [
    '0884c28025e9bdcec619134294f196b3a987352f',
    '96b37c47d4f6f61ee20f624d26406548439d134d',
    '433ef549bfd90a20d774991282490d4e757afdaa',
    'c266a823ccf1aed7c461137f2fb37aecae7ed9a5',
  ],
};
