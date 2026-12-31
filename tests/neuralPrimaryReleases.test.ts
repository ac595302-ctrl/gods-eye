import assert from 'node:assert/strict';import fs from 'node:fs';
import {deriveNeuralClusters} from '../src/features/neural-map/ui/neuralCommunityDetection';
import {retainedPublicationIdentity} from '../src/features/neural-map/ui/neuralPublicationIdentity';
import {storyGroupingBasis} from '../src/features/neural-map/ui/neuralStoryRelevance';
import {coverageAffinity,coveragePairAffinity,coverageNeighborhoodCandidates} from '../src/features/neural-map/ui/neuralCoverageGroups';
import type {NeuralGraphModeNode} from '../src/features/neural-map/ui/neuralGraphTypes';
const data=JSON.parse(fs.readFileSync(new URL('./fixtures/neural-stories/primary-releases-v1.json',import.meta.url),'utf8')) as {records:Array<{id:string;title:string;url:string;publishedAt:string;language:string}>;pairs:Array<{a:string;b:string;related:boolean;rationale:string}>};
let positives=0,negatives=0;const failures:string[]=[];
for(const pair of data.pairs){const records=[pair.a,pair.b].map(id=>data.records.find(record=>record.id===id)!);assert.ok(pair.rationale);for(const record of records)assert.ok(new URL(record.url).hostname==='www.who.int'||new URL(record.url).hostname==='www.ecb.europa.eu');
 const sources:NeuralGraphModeNode[]=records.map(record=>({id:record.id,name:record.title,entity:{type:'document',metadata:{url:record.url,publishedAt:record.publishedAt}}}));
 const actor:NeuralGraphModeNode={id:'known-who',name:'World Health Organization',entity:{type:'organization',aliases:['WHO','OMS']}},topic:NeuralGraphModeNode={id:'topic',name:'Reporting',entity:{type:'concept'}},nodes=[...sources,actor,topic],links=sources.map(source=>({source:source.id,target:topic.id,connection:{relationType:'mentions',confidence:.9}}));
 const groups=deriveNeuralClusters({nodes,links},100),together=groups.some(group=>group.relevance!=='context'&&sources.every(source=>group.nodeIds.includes(source.id)));pair.related?positives++:negatives++;if(together!==pair.related)failures.push(`${pair.a} / ${pair.b}: ${together?'false merge':'false split'}`);
 assert.deepEqual(deriveNeuralClusters({nodes:[...nodes].reverse(),links:[...links].reverse()},100).map(group=>group.id),groups.map(group=>group.id));
 if(groups.some(group=>group.semanticDimension==='publication'))assert.equal(storyGroupingBasis(groups.find(group=>group.semanticDimension==='publication')!,links),'Same publisher document');
}
const example:NeuralGraphModeNode={id:'a',name:'Decisions',entity:{type:'document',metadata:{url:data.records[0].url}}};assert.ok(retainedPublicationIdentity(example));
const who:NeuralGraphModeNode={id:'who',name:'World Health Organization',entity:{type:'organization',aliases:['WHO','OMS']}},cdc:NeuralGraphModeNode={id:'cdc',name:'CDC',entity:{type:'organization'}};
const source=(id:string,name:string):NeuralGraphModeNode=>({id,name,entity:{type:'document'}});
for(const [a,b,actors]of [
 [source('a','WHO declares mpox outbreak emergency'),source('b','La OMS declara emergencia por ebola'),[who]],
 [source('a','WHO declares mpox outbreak emergency'),source('b','CDC declara emergencia por mpox'),[who,cdc]],
 [source('a','WHO declares mpox outbreak emergency'),source('b','La OMS declara emergencia por mpox'),[]],
] as const)assert.equal(coveragePairAffinity(a,b,coverageAffinity([a,b,...actors])).score,0,'translated actions require a shared retained actor and an unmapped common subject');
const june={...example,id:'june',name:'Monetary policy decisions'},july={...example,id:'july',name:'Monetary policy decisions',entity:{type:'document',metadata:{url:data.records.find(record=>record.id==='ecb-july-en')!.url}}};assert.equal(coveragePairAffinity(june,july,coverageAffinity([june,july])).score,0,'different publisher document codes cannot merge solely on the same generic title, even without dates');
for(const url of [data.records[0].url.replace('www.ecb.europa.eu','www.ecb.europa.eu.example.test'),data.records[0].url+'?version=another',data.records[0].url.replace('.en.html','.zz.html'),'https://example.test/document.en.html'])assert.equal(retainedPublicationIdentity({...example,entity:{type:'document',metadata:{url}}}),undefined,'language stripping is publisher/document scoped');
console.log(JSON.stringify({benchmark:'primary-releases-v1',primaryRecords:data.records.length,pairs:data.pairs.length,positives,negatives,failures,independentAdjudication:'pending; this is a developer-labelled source-referenced regression, not population accuracy'},null,2));assert.deepEqual(failures,[]);

const fullSources:NeuralGraphModeNode[]=data.records.map(record=>({id:record.id,name:record.title,entity:{type:'document',metadata:{url:record.url,publishedAt:record.publishedAt}}}));
const common:NeuralGraphModeNode={id:'all-topic',name:'Reporting',entity:{type:'concept'}},fullNodes=[...fullSources,who,common],fullLinks=fullSources.map(source=>({source:source.id,target:common.id,connection:{relationType:'mentions',confidence:.9}}));
const allGroups=deriveNeuralClusters({nodes:fullNodes,links:fullLinks},100);
for(const id of ['who-2024-es','who-2024-fr'])assert.ok(allGroups.some(group=>group.relevance==='coverage'&&group.nodeIds.includes('who-2024-en')&&group.nodeIds.includes(id)&&!group.nodeIds.includes('who-2022-en')),'The translated pair must survive the full mixed corpus, not just a two-document fixture.');
console.log('Full primary-source corpus keeps translated WHO coverage across reciprocal-hub community boundaries, with distinct years separate.');

const translated=fullSources.filter(source=>['who-2024-en','who-2024-es'].includes(source.id)),separateTopics:NeuralGraphModeNode[]=translated.map((_,i)=>({id:'separate-topic-'+i,name:'Reporting '+i,entity:{type:'concept'}})),disconnected=[...translated,who,...separateTopics],separateLinks=translated.map((source,i)=>({source:source.id,target:separateTopics[i].id,connection:{relationType:'mentions',confidence:.9}}));
assert.deepEqual(coverageNeighborhoodCandidates(disconnected,separateLinks,coverageAffinity(disconnected),new Set()),[],'Alias/action/subject hints do not invent a recorded path between disconnected neighborhoods.');
const undated=fullNodes.map(node=>translated.some(source=>source.id===node.id)?{...node,entity:{...node.entity,metadata:{...node.entity?.metadata,publishedAt:undefined}}}:node);
assert.equal(coverageNeighborhoodCandidates(undated,fullLinks,coverageAffinity(undated),new Set()).some(ids=>translated.every(node=>ids.includes(node.id))),false,'An undated cross-community pair does not get an inferred publication window.');
const crowded:NeuralGraphModeNode[]=Array.from({length:33},(_,i)=>({...translated[0],id:'crowded-'+i})),crowdedNodes=[...crowded,who,common],crowdedLinks=crowded.map(source=>({source:source.id,target:common.id,connection:{relationType:'mentions',confidence:.9}}));
assert.deepEqual(coverageNeighborhoodCandidates(crowdedNodes,crowdedLinks,coverageAffinity(crowdedNodes),new Set()),[],'Common candidate buckets over 32 sources are skipped, not expanded quadratically.');
