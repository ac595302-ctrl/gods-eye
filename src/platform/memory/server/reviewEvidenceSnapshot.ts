import type { IntelRuntimeStore } from './intelRuntimeStore';
import type { MemoryRecordQuery } from './recordDetail';

import {worldGraphPins} from './worldGraphPins';
export type ReviewEvidenceQuery = {
  mapPins?:boolean;
  record: MemoryRecordQuery;
  articles: string[];
  media: string[];
};

/** A saved item and every publication used for the display must coexist in a
 * single reader snapshot. The search, placement and preview steps can take
 * seconds. Never hold a transaction open for them or trust their old rows. */
export function reviewEvidenceSnapshot(store: IntelRuntimeStore, input: ReviewEvidenceQuery) {
  if (input.articles.length > 200 || input.media.length > 22) throw Error('Select a smaller evidence set.');
  return store.withWorldMemoryReadSnapshot(() => {
    const record = store.readMemoryRecord(input.record);
    if (!record) return null;
    const articles = input.articles.length
      ? store.resolveCanonicalFeedReferences(input.articles.map(id => ({ id, url: '', includeMemorySource: true })))
      : [];
    const media = input.media.length ? store.listWorldMemoryObjects({
      objectIds: input.media, subtypes: ['video', 'social_post', 'radio_station'],
      provenance: { app: 'global-feed', kind: 'feed_item' }, limit: input.media.length,
      includeTotal: false, includeRelations: false, policyProfile: 'operator-catalog',
    }).objects : [];
    const graphPins=input.mapPins?worldGraphPins(store,[
      ...(record.selectedSourceRecord?[{objectId:record.object.id,sourceId:record.selectedSourceRecord.id}]:[]),
      ...articles.flatMap(row=>row.status==='available'&&row.objectId&&row.worldMemorySourceId?
        [{objectId:row.objectId,sourceId:row.worldMemorySourceId,article:{id:row.articleId,revision:row.revisionId}}]:[]),
      ...media.flatMap(row=>typeof row.metadata?.originSourceId==='string'?[{objectId:row.id,sourceId:row.metadata.originSourceId}]:[]),
    ]):undefined;
    return { record, articles, media,...(graphPins?{graphPins}:{}) };
  });
}
export type ReviewEvidenceSnapshot = ReturnType<typeof reviewEvidenceSnapshot>;
