import assert from 'node:assert/strict';
import {analysisDraftProblem,keepAnalysisDraft,keptAnalysisDraft,onAnalysisDraftSaved,saveKeptAnalysisDraft} from '../src/features/article-reader/ui/analysisDraft';
import {DEFAULT_BACKGROUND_READER} from '../src/shared/backgroundReader';

// The unsaved Automatic news analysis form: Done in Settings saves it even when its panel is off screen.
const sent:any[]=[];let refuse=false,told=0,whole=true;
globalThis.fetch=(async(url:any,init:any)=>{
  if(init.method==='PUT'){sent.push(JSON.parse(init.body));if(refuse)return new Response(JSON.stringify({error:'Refused'}),{status:400});}
  // The same parts as the server's status: the panel draws today's use, the counts and the last articles.
  return new Response(JSON.stringify({settings:{...DEFAULT_BACKGROUND_READER,enabled:true},...(whole?{state:'idle',note:'',today:{calls:0,inputCharacters:0,outputCharacters:0},counts:{},recent:[]}:{})}));
}) as typeof fetch;
onAnalysisDraftSaved(()=>{told++;});

assert.equal(await saveKeptAnalysisDraft(),null);assert.equal(sent.length,0,'nothing changed, nothing sent');
const draft={settings:{...DEFAULT_BACKGROUND_READER,dailyArticles:1500},publishers:' A, ,B ',customLimits:false};
keepAnalysisDraft({...draft,settings:{...draft.settings,dailyArticles:undefined}});
assert.match(await saveKeptAnalysisDraft()||'',/Articles per day/);assert.equal(sent.length,0);
assert.match(analysisDraftProblem({...draft.settings,batchSize:9})||'',/from 1 to 8/);
keepAnalysisDraft(draft);refuse=true;
assert.equal(await saveKeptAnalysisDraft(),'Refused');assert.ok(keptAnalysisDraft(),'a failed save keeps the form');assert.equal(told,0);
refuse=false;whole=false;
assert.match(await saveKeptAnalysisDraft()||'',/cannot read/);assert.ok(keptAnalysisDraft(),'an answer without its parts keeps the form');assert.equal(told,0);assert.equal(sent.length,1,'and saves nothing');
whole=true;
assert.equal(await saveKeptAnalysisDraft(),null);assert.equal(keptAnalysisDraft(),null);assert.equal(told,1);
assert.equal(sent.at(-1).dailyArticles,1500);assert.deepEqual(sent.at(-1).publishers,['A','B']);
assert.equal(sent.at(-1).enabled,true,'the switch keeps its saved value');
console.log('analysisDraft ok');
