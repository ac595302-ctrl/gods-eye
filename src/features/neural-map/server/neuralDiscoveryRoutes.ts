import { isPlaceQuery } from '../../../shared/placePath';
import type {Express,RequestHandler} from 'express';
import {z} from 'zod';
import type {WorldMemoryReadService} from '../../../platform/memory/server/worldMemoryReadService';
import {discoverMemoryTopics} from '../../../platform/memory/server/catalog/topicDiscovery';
import {createHttpRequestLifetime} from '../../../server/httpRequestLifetime';
import {memoryProvenanceSchema} from '../../../shared/memoryProvenance';
import {normalizeEntityAlias} from '../../../platform/memory/server/identity/entityIdentity';
import {serverUnifiedMemorySearch} from '../../../platform/memory/server/search/unifiedMemorySearch';
const input=z.object({query:z.string().trim().min(2).max(200),sourceIds:z.array(z.string().min(1).max(256)).max(800).optional(),provenance:memoryProvenanceSchema.optional()});
export function registerNeuralDiscoveryRoutes(app:Express,read:RequestHandler,memory:WorldMemoryReadService){
 app.post('/api/world-memory/discovery',read,async(req,res)=>{
  const parsed=input.safeParse(req.body);if(!parsed.success){res.status(400).json({error:'Enter a search of 2–200 characters and a valid source scope.'});return;}
  const lifetime=createHttpRequestLifetime(req,res);
  try{
   const result=await memory.catalog({query:parsed.data.query,wordSearch:true,sourceIds:parsed.data.sourceIds,provenance:parsed.data.provenance,includeExactLabelMatches:true,includeTotal:false,compactMetadata:true,limit:40,policyProfile:'investigative'},lifetime.signal);
   if (isPlaceQuery(parsed.data.query)) {
    if (!lifetime.signal.aborted) res.json({topics:[],records:result.objects.slice(0,8).map(record=>({
     id:record.id,label:record.displayLabel,kind:record.kind,subtype:record.subtype,
     description:record.description.slice(0,200),basis:'reported place',
    })),hasMore:result.hasMore||result.objects.length>8,graphRevision:result.graphRevision});
    return;
   }
   const unique=[...new Map([...(result.exactMatches||[]),...result.objects].map(record=>[record.id,record])).values()];const needle=parsed.data.query.toLocaleLowerCase();
   const queryTerms=normalizeEntityAlias(needle).split(' ').filter(Boolean);
   const rank=(record:typeof unique[number])=>record.kind==='entity'&&[record.displayLabel,...record.aliases].some(label=>normalizeEntityAlias(label)===normalizeEntityAlias(needle))?5:record.kind==='entity'&&queryTerms.every(term=>normalizeEntityAlias(record.displayLabel).split(' ').includes(term))?4:record.displayLabel.toLocaleLowerCase()===needle?3:record.displayLabel.toLocaleLowerCase().startsWith(needle)?2:record.aliases.some(alias=>alias.toLocaleLowerCase()===needle)?2:record.displayLabel.toLocaleLowerCase().includes(needle)?1:0;
   unique.sort((a,b)=>rank(b)-rank(a)||b.updatedAt.localeCompare(a.updatedAt)||a.id.localeCompare(b.id));
   // Fill remaining slots with meaning matches (embedding space, same scope/policy),
   // labelled as such; keyword matches keep priority. No-op when meaning search is off.
   const keywordTop=unique.slice(0,8),seen=new Set(keywordTop.map(record=>record.id));
   const meaning=keywordTop.length<8?await serverUnifiedMemorySearch({query:parsed.data.query,mode:'meaning',limit:8,sourceIds:parsed.data.sourceIds,provenance:parsed.data.provenance,policyProfile:'investigative'},lifetime.signal).catch(()=>null):null;
   const meaningRecords=(meaning?.lanes.meaning==='used'?meaning.hits.filter(hit=>hit.lanes.includes('meaning')).map(hit=>hit.object):[]).filter(record=>!seen.has(record.id)).slice(0,8-keywordTop.length);
   if(!lifetime.signal.aborted)res.json({topics:discoverMemoryTopics(parsed.data.query),records:[...keywordTop.map(record=>({id:record.id,label:record.displayLabel,kind:record.kind,subtype:record.subtype,description:record.description.slice(0,200),basis:rank(record)>=4?'entity name or alias':rank(record)>0?'name or alias':'record text'})),...meaningRecords.map(record=>({id:record.id,label:record.displayLabel,kind:record.kind,subtype:record.subtype,description:record.description.slice(0,200),basis:'similar meaning'}))],hasMore:result.hasMore||unique.length>8,graphRevision:result.graphRevision});
  }catch(error){if(!lifetime.signal.aborted)res.status(503).json({error:'Memory search is unavailable. Loaded-map matches remain available.'});}
  finally{lifetime.dispose();}
 });
}
