import type Database from 'better-sqlite3';
import {isCanonicalNewsJunkStory,selectCanonicalNewsStoryAuthority,type CanonicalNewsRelatedStory} from '../../../features/global-feed/runtime/canonical-news/canonicalNewsStoryAuthority';
import {resolveCanonicalFeedReferences} from './canonicalFeedReferences';
import {NEWS_HANDOFF_STORY_LIMIT,type NewsHandoffStory} from '../../../shared/newsHandoff';

export interface StoryReferenceInput {articleId:string;revisionId:string;title:string;coverageClusterId?:string|null}

/** The story each handed-off article belongs to (research benchmark gap 5, 7 Dec 2026: the story cluster travels with
 * Send reporting). A Feed coverage cluster becomes a canonical story when its articles are admitted; this reads that
 * stored story, chosen by the Feed's own story rules (first observation, coverage cluster, title), and the other
 * reports in it. Every other report is checked like a handed-off article (current revision, live publication, public,
 * not withdrawn) before it is listed, at most NEWS_HANDOFF_STORY_LIMIT per story, newest first. A story that is only a
 * topic or a placeholder is not a story here. Point reads through the member and observation indexes; no model call. */
export function readCanonicalNewsStories(db:Database.Database,inputs:readonly StoryReferenceInput[]):Map<string,NewsHandoffStory>{
 const result=new Map<string,NewsHandoffStory>();
 if(!inputs.length)return result;
 if(inputs.length>60)throw Error('Read the stories of at most 60 articles at a time.');
 const selected=new Set(inputs.map(input=>input.articleId));
 const membership=db.prepare(`SELECT story.id,story.story_key,story.label,story.topic,story.article_count,member.last_observed_at
  FROM intel_news_story_members member JOIN intel_news_stories story ON story.id=member.story_id WHERE member.article_id=? LIMIT 16`);
 const observed=db.prepare('SELECT story_id FROM intel_news_observations INDEXED BY idx_news_observations_revision WHERE revision_id=? ORDER BY observed_at ASC LIMIT 40');
 const members=db.prepare('SELECT article_id FROM intel_news_story_members WHERE story_id=? ORDER BY last_observed_at DESC,article_id LIMIT ?');
 const byStory=new Map<string,NewsHandoffStory|null>();
 return db.transaction(()=>{
  for(const input of inputs){
   const rows=membership.all(input.articleId)as Array<{id:string;story_key:string;label:string;topic:string|null;article_count:number;last_observed_at:string|null}>;
   if(!rows.length)continue;
   const stories:CanonicalNewsRelatedStory[]=rows.map(row=>({id:String(row.id),storyKey:String(row.story_key),label:String(row.label),topic:row.topic||null,lastObservedAt:row.last_observed_at||null}));
   const observations=(observed.all(input.revisionId)as Array<{story_id:string|null}>).map(row=>String(row.story_id||'')).filter(Boolean);
   const {primary}=selectCanonicalNewsStoryAuthority({stories,observationStoryId:observations[0],observationStoryIds:observations,coverageClusterId:input.coverageClusterId,revisionTitle:input.title});
   const stored=primary&&stories.find(story=>story.id===primary.id);
   // The authority renames a placeholder story after the article; that rename is not a stored story with other reports.
   if(!stored||isCanonicalNewsJunkStory(stored)||stored.storyKey!==primary.storyKey)continue;
   if(!byStory.has(stored.id)){
    const count=Number(rows.find(row=>row.id===stored.id)?.article_count)||0;
    const ids=(members.all(stored.id,NEWS_HANDOFF_STORY_LIMIT*3+selected.size)as Array<{article_id:string}>).map(row=>String(row.article_id)).filter(id=>!selected.has(id));
    const reports=resolveCanonicalFeedReferences(db,ids.map(id=>({id,url:''}))).flatMap(reference=>reference.status==='available'?[{
     articleId:reference.articleId,revisionId:reference.revisionId,title:reference.title,publisher:reference.publisher,date:reference.date,url:reference.url,...(reference.objectId?{objectId:reference.objectId}:{}),
    }]:[]).slice(0,NEWS_HANDOFF_STORY_LIMIT);
    byStory.set(stored.id,{storyId:stored.id,label:stored.label,reportCount:Math.max(count,1),reports});
   }
   const story=byStory.get(stored.id);
   if(story)result.set(input.articleId,story);
  }
  return result;
 })();
}
