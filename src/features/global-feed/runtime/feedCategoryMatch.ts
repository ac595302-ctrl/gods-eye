import type {Article} from '../../../store/useNewsStore';
import {reportSection} from './reportSection';
import {isCurrentArticleTopicResult,resolveArticleTopic,ARTICLE_TOPIC_REGISTRY} from './canonical-news/canonicalArticleTopics';
const registry=new Map(ARTICLE_TOPIC_REGISTRY.map(topic=>[topic.id,topic]));
const belongs=(id:string,root:string,seen=new Set<string>()):boolean=>{
 if(id===root)return true;if(seen.has(id))return false;seen.add(id);
 return registry.get(id)?.parentIds.some(parent=>belongs(parent,root,seen))||false;
};
/** A shared investigation narrows a category; it never replaces it. Category
 * provenance from the selected feed is retained for older unclassified rows. */
export function articleMatchesFeedCategory(article:Article,topic:string,inSelectedFeed=false){
 const selected=topic.trim().toUpperCase();if(selected==='ALL')return true;
 // Publishers' general feeds are entered under World as a whole; a report about sport or a company is in its own section.
 if(selected==='WORLD'&&reportSection(article)==='other')return false;
 if(article.category?.trim().toUpperCase()===selected)return true;
 // The source may belong to several configured categories; its first category
 // is not the complete feed provenance. Keep this separate from story topics.
 if(inSelectedFeed&&article.feedScopeTags?.includes(`feed-category:${selected}`))return true;
 const root=resolveArticleTopic(selected);
 if(root&&isCurrentArticleTopicResult(article.articleTopics)&&article.articleTopics.assignments.some(assignment=>assignment.evidenceIds.length>0&&belongs(assignment.id,root.id)))return true;
 // A category without a topic root (World, Tech, Cyber) cannot be decided by story
 // topics, so the selected feed's provenance keeps an uncategorized article; categories
 // with a root stay topic-decided. Empty topics were masking this (?? bug, F-hashtags).
 return inSelectedFeed&&!article.category?.trim()&&(!root||!isCurrentArticleTopicResult(article.articleTopics)||!article.articleTopics.assignments.length);
}
