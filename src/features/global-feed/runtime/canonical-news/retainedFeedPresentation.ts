import {z} from 'zod';
import type {Article} from '../../../../store/useNewsStore';
import {isCurrentArticleTopicResult, type ArticleTopicResult} from './canonicalArticleTopics';
import {isCurrentArticlePlace, type ArticlePlaceResult} from '../../../world-map/runtime/geographic-data/articlePlace';

/** A bounded display adapter over the current retained revision. This is not
 * another article store, a publisher assessment, or an admission command. */
export type RetainedFeedPresentation = Partial<Pick<Article,
  'sourceId' | 'category' | 'provider' | 'language' | 'tags' | 'feedScopeTags'
  | 'publisherDisplayName' | 'publisherResolution' | 'rawSourceLabel'
  | 'biasRating' | 'factualityRating' | 'sourceRatingBasis' | 'sourceRatingStatus'
  | 'sourceRatingScope' | 'sourceRatingConfidence' | 'owner' | 'ownership'
  | 'coverageClusterId' | 'articleTopics' | 'articlePlace'
>>;

const text = (max:number) => z.string().max(max).optional().catch(undefined);
const list = z.array(z.string().max(120)).max(24).optional().catch(undefined);
const pick = <T,K extends keyof T>(value:T, keys:readonly K[]):Pick<T,K> =>
  Object.fromEntries(keys.filter(key=>value[key]!==undefined).map(key=>[key,value[key]])) as Pick<T,K>;

function topicEnvelope(value:ArticleTopicResult):ArticleTopicResult {
  // Existing validation checks taxonomy, evidence references, display limit
  // and versions. Forward only its public contract, including nested fields.
  return {
    ...pick(value, ['schemaVersion','version','classifierVersion','taxonomyVersion',
      'providerMappingVersion','inputRevisionDigest','sourceTextRevisionDigest',
      'language','status','classificationStatus','displayCoverage','displayConceptUris','reasonCodes']),
    assignments:value.assignments.map(item=>pick(item, ['id','slug','label','canonicalId',
      'conceptUri','facet','relation','creator','why','displayLabelHint','method',
      'evidenceIds','parentUris','derivedFromUris','evidenceStrength','taxonomyVersion',
      'classifierVersion','relevance','confidence','scoreOrigin'])),
    evidence:value.evidence.map(item=>pick(item, ['id','field','text','provider',
      'vocabularyUri','vocabularyCode','language','order','start','end'])),
  };
}

const schema = z.object({
  sourceId:text(120),category:text(120),provider:text(120),language:text(32),
  tags:list,feedScopeTags:list,publisherDisplayName:text(240),rawSourceLabel:text(240),
  publisherResolution:z.enum(['registered-feed','item-source','verified-domain','page-domain','unresolved']).optional().catch(undefined),
  biasRating:z.enum(['far-left','left','lean-left','center','lean-right','right','far-right','unknown']).optional().catch(undefined),
  factualityRating:z.enum(['very-high','high','mostly-factual','mixed','low','unknown']).optional().catch(undefined),
  sourceRatingBasis:z.enum(['registered-source','resolved-publisher','unavailable']).optional().catch(undefined),
  sourceRatingStatus:z.enum(['rated','unrated']).optional().catch(undefined),
  sourceRatingScope:z.literal('source').optional().catch(undefined),
  sourceRatingConfidence:z.number().finite().min(0).max(1).optional().catch(undefined),
  owner:text(240),ownership:text(500),coverageClusterId:text(240),
  articleTopics:z.custom<ArticleTopicResult>(value=>isCurrentArticleTopicResult(value))
    .transform(topicEnvelope).optional().catch(undefined),
  articlePlace:z.custom<ArticlePlaceResult>(value=>isCurrentArticlePlace(value)).optional().catch(undefined),
});

export function readRetainedFeedPresentation(value:unknown):RetainedFeedPresentation {
  const result=schema.safeParse(value);
  return result.success?result.data:{};
}

/** Whitelist before crossing the worker boundary. The full record stays in
 * SQLite. Oversized card fields are omitted rather than silently clipped. */
export function retainedFeedPresentation(details:Record<string,unknown>):RetainedFeedPresentation {
  const kept:Record<string,unknown>={};
  for(const key of Object.keys(schema.shape)){
    const value=details[key];
    if(value===undefined||value===null)continue;
    const size=(typeof value==='string'?value:JSON.stringify(value)).length;
    if(size<=(key==='articleTopics'?48_000:key==='articlePlace'?8_000:4_000))kept[key]=value;
  }
  return readRetainedFeedPresentation(kept);
}
