import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { investigationContextKey, type InvestigationContext } from '../src/shared/investigationContext';
import { sameSource } from '../src/shared/sourceDependencies';
import { reportsReferencingSource } from '../src/features/report-studio/runtime/reportSourceImpact';

// Exercise the actual Story publication projector, including old saved graph payloads.
const bundle=await build({entryPoints:['src/features/neural-map/ui/NeuralClusterStory.tsx'],bundle:true,write:false,format:'cjs',platform:'node',packages:'external',loader:{'.css':'empty'},logLevel:'silent'});
const module={exports:{} as any},require=createRequire(import.meta.url);
new Function('require','module','exports',bundle.outputFiles[0].text)(require,module,module.exports);
const publicationStory=module.exports.publicationStory;
const url='https://www.cbssports.com/nfl/news/fixture-injury-report/';
const node=(id:string,metadata:any)=>({id,name:'NFL fixture injury report',entity:{id,name:'NFL fixture injury report',type:'document',source:'CBS Sports',metadata:{publishedAt:'2026-10-22T01:02:00Z',...metadata}}});
const saved=JSON.parse(JSON.stringify([
  node('old',{url:url+'?utm_source=cbs-sports',canonicalArticleId:'article-one',canonicalRevisionNumber:1}),
  node('current',{url:url+'?utm_source=cbs-nfl',canonicalArticleId:'article-one',canonicalRevisionNumber:2}),
  node('legacy',{article:{link:url+'#section',pubDate:'2026-10-22T01:02:00Z'}}),
  node('different-publication',{url:'https://another-publisher.com/injury-report',canonicalArticleId:'other'}),
]));
const rows=publicationStory(saved);
assert.deepEqual(rows.map((row:any)=>row.node.id),['current','different-publication'],'one article across revisions, tracking URLs and legacy saved nodes; independent publication stays distinct');
assert.equal(saved.length,4,'historical saved source records are not destroyed');
const old:InvestigationContext={kind:'article',title:'Source',url:url+'?utm_source=feed'};
const current:InvestigationContext={kind:'article',title:'Source again',url:url+'#fragment'};
assert.equal(investigationContextKey(old),investigationContextKey(current),'pin UI and saved reference lookup use one publication key');
assert.equal(sameSource(old,current),true);
assert.equal(sameSource(old,{...current,url:'https://another-publisher.com/injury-report'}),false,'shared headline is never cross-publisher identity');
const report:any={id:'report',title:'Saved report',updatedAt:2,citations:[{url:old.url}],investigationSnapshot:{capturedAt:'2026-10-22T00:00:00Z',investigation:{annotations:[{context:old},{context:current}]},receipts:[]}};
assert.equal(reportsReferencingSource([JSON.parse(JSON.stringify(report))],current)[0].references.length,1,'saved report duplicate pins count as one source dependency');
assert.equal(reportsReferencingSource([{...report,investigationSnapshot:undefined}],current)[0].citationOnly,true,'old citation URLs remain discoverable through their canonical publication URL');
console.log('Saved Story/legacy revision, investigation pin, report dependency/citation and serialization continuity passed without rewriting historical evidence.');
