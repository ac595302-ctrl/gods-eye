import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type Database from 'better-sqlite3';
import type { AlertArticle } from '../src/features/alerts/server/alertRules';
import type { ArticlePlaceResult } from '../src/features/world-map/runtime/geographic-data/articlePlace';

// All News admissions, lifecycle operations and alert writes belong only to this temporary owner.
const dir = await mkdtemp(path.join(os.tmpdir(), 'situation-article-owner-'));
Object.assign(process.env, { GODS_EYE_DATA_DIR: dir, GODS_EYE_WORKSPACE_DB: path.join(dir, 'workspace.sqlite'),
  GODS_EYE_WORLD_MEMORY_DIR: path.join(dir, 'world'), GODS_EYE_ENV_DIR: path.join(dir, 'env') });
const { IntelRuntimeStore } = await import('../src/platform/memory/server/intelRuntimeStore');
const { onNewsRevisionCreated } = await import('../src/platform/memory/server/newsRevisionSignal');
const { cloudModelMayRead } = await import('../src/platform/memory/server/worldMemoryReadPolicySql');
const { createAlertEngine } = await import('../src/features/alerts/server/alertEngine');
const { createAlertMemory, alertRecordContent } = await import('../src/features/alerts/server/alertMemory');
const { mapArticleReader } = await import('../src/features/report-studio/server/reportMapPolicy');
const { checkedAlertArticles, committedAlertArticles } = await import('../src/features/alerts/server/alertPlaces');
const { situationSourceAvailable, situationSourceMatches, setSituationAlertsAccess, situationAlertArticlesAvailable } = await import('../src/features/alerts/server/alertSituationSource');
const { planAppMemoryWrite } = await import('../src/platform/memory/adapter/appDataAdapter');
const { createWorldMemoryIngressEnvelope } = await import('../src/features/unified-memory/runtime/worldMemoryIngressIdentity');
const { captureWorldScene, withSituationWatch } = await import('../src/features/world-map/ui/worldScenes');
const { worldViewItem, worldViewChangedAt, WORLD_VIEWS_FEATURE } = await import('../src/features/world-map/ui/worldViewsMemory');
const { worldViewRevisionText } = await import('../src/shared/worldViewRevision');
const { ARTICLE_PLACE_SCHEMA, ARTICLE_PLACE_RESOLVER_VERSION } = await import('../src/features/world-map/runtime/geographic-data/articlePlace');
const store = new IntelRuntimeStore(path.join(dir, 'workspace.sqlite'));
const db = (store as unknown as { db: Database.Database }).db;
const queued: AlertArticle[] = [], stop = onNewsRevisionCreated(article => queued.push(article));
const now = Date.now(), at = new Date(now).toISOString();
const observe = (id: string, metadata: Record<string, unknown> = {}) => store.ingestCanonicalNewsObservation({
  title: 'Port closed after the storm ' + id, summary: 'Ferries suspended at Island harbour.',
  publisher: 'Synthetic Wire', publishedAt: at, topic: 'WORLD', provider: 'rss',
  producerId: 'synthetic-source-validation', url: 'https://example.org/port/' + id, metadata,
});
const read = (batch: readonly AlertArticle[]) => committedAlertArticles(db, batch);
const owner = createAlertEngine({ file: path.join(dir, 'alerts.json'), now: () => now,
  story: () => ({ id: 'port-weather', label: 'Storm strikes harbour', topic: 'WORLD', firstSeenAt: at,
    publishers: Array.from({ length: 8 }, (_, i) => ({ name: 'Publisher ' + i, firstSeenAt: at })) }) });
const memory = createAlertMemory({ engine: owner, store: () => store, now: () => now });
try {
  assert.throws(db.transaction(() => { observe('rollback'); throw Error('rollback after signal'); }), /rollback/);
  assert.equal(queued.length, 1, 'actual admission signal can outlive its transaction');
  const withdrawn = observe('withdrawn');
  store.reviewCanonicalNewsProjection(withdrawn.projection.id, { decision: 'approve' });
  store.reviewCanonicalNewsProjection(withdrawn.projection.id, { decision: 'revoke', reason: 'Synthetic withdrawal' });
  const refused = observe('refused');
  store.reviewCanonicalNewsProjection(refused.projection.id, { decision: 'reject', reason: 'Synthetic refusal' });
  observe('private', { sourceType: 'twitter' });
  observe('generated', { generatedBy: 'model' });
  const changed = observe('changed');
  store.reviewCanonicalNewsProjection(changed.projection.id, { decision: 'approve' });
  const valid = observe('valid');
  store.reviewCanonicalNewsProjection(valid.projection.id, { decision: 'approve' });
  store.promoteCanonicalNewsProjection(valid.projection.id, {});
  const attempted: string[] = [];
  const placed: ArticlePlaceResult = { schemaVersion: ARTICLE_PLACE_SCHEMA, resolverVersion: ARTICLE_PLACE_RESOLVER_VERSION,
    status: 'resolved', basis: 'source_supported_place_mention', eventLocation: false, inputDigest: 'synthetic',
    place: { label: 'Island harbour', lat: -17, lng: 179, precision: 'city', confidence: 0.9, region: 'asia-pacific',
      method: 'deterministic', evidence: ['summary'], spans: [] } };
  const result = await checkedAlertArticles(queued.map(row => ({ ...row, title: 'Forged title supplied by signal' })), {
    read, places: async requests => {
      attempted.push(...requests.map(item => item.key));
      assert.ok(requests.every(item => item.title.startsWith('Port closed')));
      if (requests.some(item => item.key === changed.revision.id)) {
        store.reviewCanonicalNewsProjection(changed.projection.id, { decision: 'revoke', reason: 'Withdrawn during place check' });
      }
      return Object.fromEntries(requests.map(item => [item.key, placed]));
    },
  });
  assert.deepEqual(attempted, [changed.revision.id, valid.revision.id]);
  assert.deepEqual(result.articles.map(row => row.place?.revisionId), [valid.revision.id]);
  assert.deepEqual(read([{ ...result.articles[0], revisionId: changed.revision.id }]), []);
  // World Map reports consult the same committed source owner. The entire
  // historical batch can resolve only its remaining exact public edition.
  const reportArticles = mapArticleReader(read);
  const records = queued.map(({ articleId, revisionId }) => ({ articleId, revisionId }));
  const available = reportArticles(records);
  assert.deepEqual(available.map(item => [item.articleId, item.revisionId]), [[valid.article.id, valid.revision.id]]);
  assert.equal(available[0].title, 'Port closed after the storm valid');
  assert.deepEqual(reportArticles([{ articleId: valid.article.id, revisionId: changed.revision.id }]), []);
  const scope = { viewId: randomUUID(), revision: now, words: ['Island harbour'], area: { north: -15, south: -19, west: 178, east: -178 } };
  owner.putRule(null, { name: 'Private operational watch', keywords: [], topics: [], publishers: [], match: 'any',
    agent: 'intel-search', instructions: '', enabled: true, notifyAt: 'off', sendTo: [], situation: scope });
  for (const item of result.articles) owner.evaluate(item);
  assert.equal(owner.alerts().length, 1);
  assert.equal(owner.alerts()[0].sources[0].articleId, valid.article.id);
  memory.flushNow();
  const alert = owner.alerts()[0];
  assert.ok(alert.memory?.sourceId, 'the local record is retained by the real Memory adapter');
  const source = store.getWorldMemorySourceById(alert.memory.sourceId)!;
  const policy = source.metadata.policyEnvelope as Record<string, string>;
  assert.deepEqual([source.sensitivity, policy.modelProcessing, policy.exportPolicy], ['restricted', 'prohibited', 'prohibited']);
  assert.equal(cloudModelMayRead({ sensitivity: source.sensitivity, modelProcessing: policy.modelProcessing }), false);
  assert.deepEqual(owner.matches(), []);
  assert.deepEqual(owner.rankable(0, 20), []);

  // A linked rule uses the same established public-news projection, but a
  // durable derivative cannot acquire an Alerts grant missing from its News parent.
  const scene = captureWorldScene('Synthetic linked island', {camera:null,layers:{},cameras:[]}, {
    createdAt:at, words:['Island harbour'], area:{north:-15,south:-19,west:178,east:-178},verified:[],
  });
  const plan = planAppMemoryWrite(WORLD_VIEWS_FEATURE, worldViewItem(scene));
  assert.equal(plan.mode, 'retained');
  const kept = store.retainLibraryCapture(createWorldMemoryIngressEnvelope(plan.packet));
  assert.ok('objectId' in kept && kept.objectId);
  const [situationParent] = store.parentRecordPolicies([kept.objectId]);
  assert.ok(situationParent.live);
  const pin = {objectId:kept.objectId,revision:situationParent.revision,
    sources:situationParent.sources.map(({sourceId,version}) => ({sourceId,version}))};
  const linkedScope = {viewId:scene.id,revision:worldViewChangedAt(scene),words:scene.watch!.words,area:scene.watch!.area,parent:pin};
  setSituationAlertsAccess(linkedScope,scene.name,true,store);
  const linked = createAlertEngine({file:path.join(dir,'linked-alerts.json'),now:() => now,
    story: () => ({ id:'linked-port-weather',label:'Storm strikes harbour',topic:'WORLD',firstSeenAt:at,
      publishers:Array.from({length:8},(_,i) => ({name:'Publisher '+i,firstSeenAt:at})) }),
    situationAvailable: ref => situationSourceAvailable(ref,store),
    situationMatches: (ref,name) => situationSourceMatches(ref,name,store),
    situationArticlesAvailable: item => situationAlertArticlesAvailable(item,read),
    situationMemoryAvailable: item => !!item.memory?.objectId && !!store.getWorldMemoryObject(item.memory.objectId)});
  const linkedMemory=createAlertMemory({engine:linked,store:() => store,now:() => now});
  try {
    const linkedRule=linked.putRule(null,{name:scene.name,keywords:[],topics:[],publishers:[],match:'any',agent:'intel-search',instructions:'',
      enabled:true,notifyAt:'digest',sendTo:[],situation:linkedScope});
    linked.evaluate(result.articles[0]);
    assert.equal(linked.alerts().length,1,'checked public news still triggers the linked rule');
    assert.notEqual(linked.alerts()[0].tier,'log');
    linkedMemory.flushNow();
    assert.equal(linked.alerts()[0].memory,undefined,'no derivative claims a grant absent from the News parent');

    // Only this isolated fixture simulates a News owner explicitly approving
    // Alerts on the article's existing receipts; production policy is unchanged.
    const articleObject=store.findCanonicalNewsArticleRecordId({articleId:valid.article.id});
    assert.ok(articleObject);
    const [newsParent]=store.parentRecordPolicies([articleObject]);
    assert.ok(newsParent.live && newsParent.sources.length);
    const policies=new Map(newsParent.sources.map(source => [source.sourceId,source.policy]));
    const updatePolicy=db.prepare("UPDATE intel_world_memory_sources SET metadata_json=json_set(metadata_json,'$.policyEnvelope.allowedApplications',json(?)) WHERE id=?");
    for(const source of newsParent.sources){
      const old=source.policy as {allowedApplications:string[]};
      updatePolicy.run(JSON.stringify([...old.allowedApplications,'alerts']),source.sourceId);
    }
    const alertId=linked.alerts()[0].id;
    linkedMemory.queue(alertId); linkedMemory.flushNow();
    const savedAlert=linked.rawAlert(alertId);
    assert.ok(savedAlert?.memory?.objectId && savedAlert.memory.sourceId,'both authorized parents yield a retained alert');
    const alertObjectId=savedAlert.memory.objectId, alertSourceId=savedAlert.memory.sourceId;
    const alertSource=store.getWorldMemorySourceById(alertSourceId)!;
    const payloadNamespace='saved-file-'+alertSource.contentHash;
    assert.ok(store.getWorldMemoryObject(alertObjectId));
    assert.ok(store.readMemoryRecord({id:alertObjectId,sourceId:alertSourceId,payloadNamespace})?.sourceDataAvailable);
    assert.ok(store.listWorldMemoryObjects({objectIds:[alertObjectId],policyProfile:'operator-catalog'}).objects.length);
    const [alertParent]=store.parentRecordPolicies([alertObjectId]);
    assert.ok(alertParent.live);
    const secondary=planAppMemoryWrite('notepad-notes',{id:randomUUID(),type:'note',scope:'note',timestamp:now,
      content:{title:'Synthetic copied alert',text:'A secondary copy'},memoryContract:{record:'note',parentRecordPins:[{
        objectId:alertObjectId,revision:alertParent.revision,sources:alertParent.sources.map(({sourceId,version})=>({sourceId,version}))}]}});
    assert.equal(secondary.mode,'retained');
    assert.throws(() => store.retainLibraryCapture(createWorldMemoryIngressEnvelope(secondary.packet)),/cannot be copied/,
      'an unguarded secondary record cannot outlive this linked alert');
    const fake = planAppMemoryWrite('alerts',{id:randomUUID(),type:'alert',scope:'alerts:forged',timestamp:now,
      content:alertRecordContent(savedAlert,[]),memoryContract:{record:'alert',sensitivity:'restricted',
        policy:{exportPolicy:'prohibited',modelProcessing:'prohibited',allowedApplications:['alerts']}}});
    assert.equal(fake.mode,'retained');
    fake.packet.metadata={...fake.packet.metadata,linkedSituationAlert:true,
      parentRecordPins:(alertSource.metadata.parentRecordPins as Array<{objectId:string}>).filter(parent=>parent.objectId!==pin.objectId)};
    assert.throws(() => store.retainLibraryCapture(createWorldMemoryIngressEnvelope(fake.packet)),/exact current situation/,
      'a client cannot drop the situation parent while keeping its match');
    assert.throws(() => store.ingestWorldMemoryEnvelopeV2(createWorldMemoryIngressEnvelope(fake.packet)),/Alerts adapter/,
      'raw ingress cannot bypass the linked-alert owner');

    setSituationAlertsAccess(linkedScope,scene.name,false,store);
    assert.equal(store.getWorldMemoryObject(alertObjectId),null,'a revoked situation grant hides the retained object');
    assert.equal(store.getWorldMemoryObjectIdentity(alertObjectId),null,'the cheap identity lookup honors the same parent guard');
    assert.equal(store.getWorldMemorySourceById(alertSourceId),null,'the exact source lookup also honors the parent');
    assert.equal(store.readMemoryRecord({id:alertObjectId,sourceId:alertSourceId,payloadNamespace}),null);
    assert.equal(store.readWorldMemoryEntityEvidence([alertObjectId]).entities[0].label,'','identity evidence cannot reveal a masked alert title');
    assert.throws(() => store.readStructuredMemoryPayload(alertSourceId,payloadNamespace),/source changed|access was removed/);
    assert.equal(store.getWorldMemorySourceIntelligence(alertSourceId),null);
    assert.equal(store.listWorldMemorySources({sourceApp:'alerts'}).sources.some(source=>source.id===alertSourceId),false);
    assert.equal(linked.alerts()[0].situationUnavailable,true);
    assert.equal((db.prepare('SELECT deleted_at FROM intel_world_memory_sources WHERE id=?').get(alertSourceId) as {deleted_at:string|null}).deleted_at,null,
      'the original retained source stays intact for recovery');
    setSituationAlertsAccess(linkedScope,scene.name,true,store);
    assert.ok(store.getWorldMemoryObject(alertObjectId),'restoring the exact grant makes the same retained object readable');

    const edited=withSituationWatch(scene,{...scene.watch!,question:'Is the harbour open?'});
    const editedPlan=planAppMemoryWrite(WORLD_VIEWS_FEATURE,worldViewItem(edited));
    assert.equal(editedPlan.mode,'retained');
    editedPlan.packet.metadata={...editedPlan.packet.metadata,worldViewBases:[createHash('sha256').update(worldViewRevisionText(scene)).digest('hex')]};
    store.retainLibraryCapture(createWorldMemoryIngressEnvelope(editedPlan.packet));
    assert.equal(store.getWorldMemoryObject(alertObjectId),null,'a new situation edition hides the older linked record');
    assert.equal(linked.rules()[0].situationBlocked,true,'the earlier rule cannot watch the edited source');
    const [editedParent]=store.parentRecordPolicies([pin.objectId]);
    assert.ok(editedParent.live);
    const editedPin={objectId:pin.objectId,revision:editedParent.revision,
      sources:editedParent.sources.map(({sourceId,version}) => ({sourceId,version}))};
    const editedScope={...linkedScope,revision:worldViewChangedAt(edited),parent:editedPin};
    linked.putRule(linkedRule.id,{name:edited.name,keywords:[],topics:[],publishers:[],match:'any',agent:'intel-search',instructions:'',
      enabled:true,notifyAt:'digest',sendTo:[],situation:editedScope,expectedUpdatedAt:linkedRule.updatedAt});
    linked.evaluate(result.articles[0]);
    const renewed=linked.alerts().find(item=>!item.situationUnavailable);
    assert.ok(renewed && renewed.id!==alertId,'an old blocked alert does not absorb a new matching edition');
    linkedMemory.flushNow();
    const renewedObject=linked.rawAlert(renewed.id)?.memory?.objectId;
    assert.ok(renewedObject && store.getWorldMemoryObject(renewedObject),'reviewing the new parent permits a new exact retained alert');

    for(const [sourceId,policy] of policies){
      const old=policy as {allowedApplications:string[]};
      updatePolicy.run(JSON.stringify(old.allowedApplications),sourceId);
    }
    assert.equal(store.getWorldMemoryObject(renewedObject),null,'a removed article grant masks the derived record');
    assert.equal(linked.alerts().find(item=>item.id===renewed.id)?.situationUnavailable,undefined,'the checked public-news local alert still works');
    assert.equal(linked.alerts().find(item=>item.id===renewed.id)?.memory,undefined,'the now-unavailable Memory copy is not advertised');
    store.reviewCanonicalNewsProjection(valid.projection.id,{decision:'revoke',reason:'Synthetic later withdrawal'});
    assert.equal(linked.alerts()[0].situationUnavailable,true);
    assert.doesNotMatch(JSON.stringify(linked.alerts()),/Port closed|Island harbour/);
  } finally { linkedMemory.stop(); linked.flushNow(); }
} finally {
  stop();
  memory.stop();
  owner.flushNow();
  store.close();
  await rm(dir, { recursive: true, force: true });
}
