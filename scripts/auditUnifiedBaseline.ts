/** Read-only source inventory. Signals are candidates, never proof of connection
 * or dead code. No app/provider/database access and no source text in outputs. */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {execFileSync} from 'node:child_process';
import ts from 'typescript';
import {FEATURE_MANIFEST} from '../src/platform/featureManifest';
import {FEATURE_SOURCE_OWNERS} from '../src/platform/featureSourceOwners';
import {baselineProvenance, createBaselineOutput} from './audit/baselineOutput';
const root=process.cwd(),out=createBaselineOutput(root,process.argv[2]);
const commit=execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim();
const workingTreeChanges=execFileSync('git',['status','--porcelain','--untracked-files=no'],{encoding:'utf8'}).trim().split('\n').filter(Boolean);
const tracked=execFileSync('git',['ls-files','-z'],{encoding:'utf8'}).split('\0').filter(Boolean).sort();
const files:any[]=[],segments:any[]=[],signals:any[]=[],imports:any[]=[],searches:any[]=[],routes:any[]=[];
const authored=/\.(?:tsx?|jsx?|mjs|cjs|css|scss|html|json|py|swift|sh|ya?ml|toml)$/i;
const executable=/\.(?:tsx?|jsx?|mjs|cjs)$/i;
const id=(value:string)=>crypto.createHash('sha256').update(value).digest('hex').slice(0,14);
const signalKinds:[string,RegExp][]=[
 ['canonical-write',/\b(?:ingestWorldMemory|queueWorldMemoryIngest|upsertWorldMemoryObject|promoteWorldMemory|retainCanonicalReaderAnalysis|retainCompletedResearch|retainReaderAnalysis|projectReaderEntities|admitUnifiedNewsArticle)\b/],
 ['canonical-read',/\b(?:listWorldMemoryObjects|getWorldMemoryGraphV2|readMemoryRecord|readReaderAnalysis|getWorldMemoryObject|searchCanonicalFeedReferences|queryWorldViewSources)\b/],
 ['independent-or-operational-persistence',/\b(?:localStorage|sessionStorage|indexedDB|new Database|persist\(|addAppData|saveFile|saveMemory|useFileSystem)\b/],
 ['explicit-projection-opt-out',/projectToWorldMemory\s*:\s*false|memoryProjection\s*:\s*['"]none['"]/],
 ['client-store-reference',/\buse(?:App|Blackboard|Entity|News|FlashWire|ReaderIntel|IntelSearch|Notepad)Store\b/],
 ['vector-or-identity',/\b(?:normalizeEmbedding|buildWorldMemoryEmbedding|embeddingDimensions|findAnchoredEntity|mergeWorldMemoryObjects|reconcileCanonicalExactDuplicates)\b/],
];
function resolveRelative(owner:string,spec:string){
 const base=path.resolve(path.dirname(path.join(root,owner)),spec);
 const tries=[base,...['.ts','.tsx','.js','.jsx','.mjs','.cjs','.json','.css','.scss'].map(e=>base+e),...['.ts','.tsx','.js','.jsx'].map(e=>path.join(base,'index'+e))];
 if(/\.js$/.test(base))tries.push(base.slice(0,-3)+'.ts',base.slice(0,-3)+'.tsx');
 return tries.find(p=>fs.existsSync(p)&&fs.statSync(p).isFile());
}
for(const name of tracked){
 const absolute=path.join(root,name);if(!fs.existsSync(absolute)||!fs.statSync(absolute).isFile())continue;
 const bytes=fs.statSync(absolute).size,sourceLike=authored.test(name),isDoc=/\.md$/i.test(name);
 const category=/^(?:dist|node_modules|desktop\/out|vendor)\//.test(name)?'generated/vendor':sourceLike?'first-party source/config/test':isDoc?'documentation':'asset/reference';
 const text=sourceLike||isDoc?fs.readFileSync(absolute,'utf8'):'';
 const lines=text?text.split('\n'):[],featureDir=name.match(/^src\/features\/([^/]+)/)?.[1];
 const featureOwner=featureDir?FEATURE_SOURCE_OWNERS[featureDir]:undefined;
 const features=featureOwner?.featureIds||[];
 const owner=features.join(',')||(featureDir?(featureOwner?'infrastructure:'+featureDir:'UNREGISTERED FEATURE OWNER:'+featureDir):name.startsWith('src/')?'shared/platform':name.split('/')[0]);
 const fileId='CODE-'+id(name);
 files.push({id:fileId,path:name,category,provenance:baselineProvenance(name),owner,lines:lines.length,bytes,sha256:crypto.createHash('sha256').update(fs.readFileSync(absolute)).digest('hex'),status:'inventoried; semantic line review pending'});
 if(sourceLike&&category!=='generated/vendor'){
  for(let start=1;start<=lines.length;start+=160)segments.push({id:fileId+':'+start,path:name,owner,start,end:Math.min(start+159,lines.length),status:'unreviewed',disposition:'pending source/caller reconciliation'});
  lines.forEach((line,i)=>{
   for(const [kind,re]of signalKinds)if(re.test(line))signals.push({id:'SIG-'+id(name+':'+i+':'+kind),path:name,line:i+1,owner,kind,status:'candidate; trace required'});
   if(/placeholder\s*[:=].*(?:search|find|filter)|aria-label\s*=.*(?:[Ss]earch|[Ff]ind|[Ff]ilter)|\b(?:searchAppWideData|filterAppSearchIndex|buildAppWideSearchIndex)\b/.test(line))searches.push({id:'SEARCH-'+id(name+':'+i),path:name,line:i+1,owner,status:'unreviewed',classification:'pending research/filter/provider/command classification'});
  });
 }
 if(executable.test(name)){
  const source=ts.createSourceFile(name,text,ts.ScriptTarget.Latest,true,name.endsWith('x')?ts.ScriptKind.TSX:ts.ScriptKind.TS);
  const addImport=(node:ts.Node,spec:string,kind:string)=>{const target=spec.startsWith('.')?resolveRelative(name,spec):undefined;imports.push({id:'IMP-'+id(name+':'+node.pos+':'+spec),path:name,line:source.getLineAndCharacterOfPosition(node.getStart(source)).line+1,specifier:spec,kind,target:target?path.relative(root,target):'',status:spec.startsWith('.')?(target?'resolved static import':'unresolved candidate; manual check required'):'package/alias; not a broken-link finding'});};
  function walk(node:ts.Node){
   if((ts.isImportDeclaration(node)||ts.isExportDeclaration(node))&&node.moduleSpecifier&&ts.isStringLiteral(node.moduleSpecifier))addImport(node,node.moduleSpecifier.text,ts.isImportDeclaration(node)?'static-import':'reexport');
   if(ts.isCallExpression(node)&&node.arguments[0]&&ts.isStringLiteral(node.arguments[0])){
    if(node.expression.kind===ts.SyntaxKind.ImportKeyword||node.expression.getText(source)==='require')addImport(node,node.arguments[0].text,'dynamic-literal');
    if(ts.isPropertyAccessExpression(node.expression)&&['get','post','put','delete','patch'].includes(node.expression.name.text)&&/^\/(?:api|world-memory|canonical-news|memory|news)/.test(node.arguments[0].text))routes.push({path:name,line:source.getLineAndCharacterOfPosition(node.getStart(source)).line+1,method:node.expression.name.text,route:node.arguments[0].text,owner,status:'unreviewed handler and host binding'});
   }
   ts.forEachChild(node,walk);
  }walk(source);
 }
}
const hosts=FEATURE_MANIFEST.flatMap(f=>f.hostBindings.map(h=>({id:'HOST-'+id(f.id+':'+h.host+':'+h.hostId),feature:f.id,label:f.publicLabel,status:f.status,host:h.host,hostId:h.hostId,route:h.routePath||'',read:'unassessed',write:'unassessed',ui:'uninspected',canonicalDisposition:'pending actual source and computer-use reconciliation'})));
const summary={schema:'gods-eye.baseline-inventory/v1',createdAt:new Date().toISOString(),sourceCommit:commit,sourceAuthority:'Tracked working-tree files; per-file SHA-256 identifies observed bytes. Commit is the starting point, not proof of a clean tree.',workingTreeChanges,features:FEATURE_MANIFEST.length,hosts:hosts.length,trackedFiles:files.length,firstPartyFiles:files.filter(f=>f.category==='first-party source/config/test').length,sourceLines:files.filter(f=>f.category==='first-party source/config/test').reduce((s,f)=>s+f.lines,0),segments:segments.length,signals:signals.length,imports:imports.length,unresolvedRelativeImports:imports.filter(i=>i.status.startsWith('unresolved')).length,searchCandidates:searches.length,routes:routes.length,limits:['Static inventory is not semantic review, connection proof, runtime reachability or dead-code proof.','No private app database, environment files, provider credentials, untracked artifacts or source bodies exported.','Every segment starts unreviewed; handwritten trace/evidence records are separate.','Source-like categories include historical/reference and generated lockfile material; their semantic provenance still needs manual classification.']};
const tables={files,segments,signals,imports,searches,routes,hosts};
for(const [name,rows]of Object.entries(tables)){
 fs.writeFileSync(path.join(out,name+'.json'),JSON.stringify(rows,null,2));
 if(rows.length){const keys=Object.keys(rows[0]);const cell=(v:unknown)=>'"'+String(v??'').replaceAll('"','""')+'"';fs.writeFileSync(path.join(out,name+'.csv'),[keys.map(cell).join(','),...rows.map(row=>keys.map(k=>cell((row as any)[k])).join(','))].join('\n')+'\n');}
}
for(const file of files.filter(f=>f.category==='first-party source/config/test')){const spans=segments.filter(s=>s.path===file.path);let next=1;for(const span of spans){if(span.start!==next||span.end<span.start)throw Error('Non-contiguous line inventory: '+file.path);next=span.end+1;}if(next!==file.lines+1)throw Error('Missing line inventory: '+file.path);}
fs.writeFileSync(path.join(out,'summary.json'),JSON.stringify(summary,null,2));
console.log(JSON.stringify(summary,null,2));
