import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import ts from 'typescript';
import {remainingServerOwners,retainedHostServerFiles} from './remainingServerOwners.mjs';
import {remainingServiceOwners} from './remainingServiceOwners.mjs';

// Repeatable preflight/dry run, one-shot application. Only path literals change;
// all moved source bytes are recoverable from the ledger, including imports.
const serviceSlice=process.argv.includes('--services');
const root=process.cwd(),ledgerPath='tests/ledgers/'+(serviceSlice?'service':'remaining')+'-owner-migration.json';
if(fs.existsSync(ledgerPath))throw Error('This ownership slice already has a ledger. Use a new reviewed slice, not a rewrite of its baseline.');
const owners={...(serviceSlice?remainingServiceOwners:remainingServerOwners)};
if(!serviceSlice)for(const file of fs.readdirSync('src/server'))if(file.endsWith('.ts')&&!owners['src/server/'+file]&&!retainedHostServerFiles.has(file))throw Error('Unclassified server owner: '+file);
const ignored=new Set(['node_modules','.git','dist','out','backend','test-results','playwright-report','output','.data','.cache','reference','artifacts']);
const walk=dir=>fs.readdirSync(dir,{withFileTypes:true}).flatMap(entry=>{if(ignored.has(entry.name)||entry.isSymbolicLink())return[];const target=path.join(dir,entry.name);return entry.isDirectory()?walk(target):[path.relative(root,target)];});
const files=walk(root),existing=new Set(files),mapped=file=>owners[file]||file;
if(serviceSlice)for(const file of files.filter(file=>file.startsWith('src/services/')&&file.endsWith('.ts')))if(!owners[file])throw Error('Unclassified service '+file);
const moves=Object.entries(owners).map(([from,to])=>({from,to}));
for(const move of moves){if(!existing.has(move.from))throw Error('Missing source '+move.from);if(fs.existsSync(move.to))throw Error('Collision '+move.to);}
if(new Set(moves.map(move=>move.to)).size!==moves.length)throw Error('Duplicate owner destination');
const candidates=file=>[file,...['.ts','.tsx','.mjs','.js','.css','.json'].map(ext=>file+ext),...['index.ts','index.tsx','index.js'].map(name=>file+'/'+name)];
const explicit=moves.sort((a,b)=>b.from.length-a.from.length);
function rewrite(owner,value){
  if(value.startsWith('.')){
    const absolute=path.resolve(root,path.dirname(owner),value),target=candidates(path.relative(root,absolute)).find(file=>existing.has(file));
    if(target&&(mapped(owner)!==owner||mapped(target)!==target)){
      let relative=path.relative(path.dirname(mapped(owner)),mapped(target));
      if(path.resolve(root,target)!==absolute)relative=path.basename(target).startsWith('index.')?path.dirname(relative):relative.replace(/\.(?:tsx?|m?js)$/,'');
      return relative.startsWith('.')?relative:'./'+relative;
    }
  }
  for(const move of explicit)if(value.includes(move.from))return value.replaceAll(move.from,move.to);
  return value;
}
const plan=[];
const frozenSourceTests=new Set(['tests/globalFeedPerformanceRollback.test.ts','tests/serverFeatureExtractionParity.test.ts','tests/residualServerCompositionParity.test.ts','scripts/verifyFeatureOwnerMigration.mjs']);
for(const owner of files){
  if(!/\.(?:tsx?|m?js)$/.test(owner)||owner.startsWith('scripts/organize')||/^scripts\/remaining(?:Server|Service)Owners\.mjs$/.test(owner)||frozenSourceTests.has(owner))continue;
  const source=fs.readFileSync(owner,'utf8'),edits=[],ast=ts.createSourceFile(owner,source,ts.ScriptTarget.Latest,true,owner.endsWith('.tsx')?ts.ScriptKind.TSX:ts.ScriptKind.TS);
  const visit=node=>{if(ts.isStringLiteral(node)||ts.isNoSubstitutionTemplateLiteral(node)){const next=rewrite(owner,node.text);if(next!==node.text){const before=node.getText(ast),quote=before[0],after=quote+next.replaceAll('\\','\\\\').replaceAll(quote,'\\'+quote).replaceAll('\n','\\n').replaceAll('\r','\\r')+quote;edits.push({start:node.getStart(ast),end:node.end,before,after});}}else ts.forEachChild(node,visit);};visit(ast);
  let next=source;for(const edit of edits.sort((a,b)=>b.start-a.start))next=next.slice(0,edit.start)+edit.after+next.slice(edit.end);
  if(mapped(owner)!==owner||next!==source)plan.push({from:owner,to:mapped(owner),source,next,edits});
}
const packageSource=fs.readFileSync('package.json','utf8');let packageNext=packageSource;
for(const move of explicit)packageNext=packageNext.replaceAll(move.from,move.to);
if(packageNext!==packageSource)plan.push({from:'package.json',to:'package.json',source:packageSource,next:packageNext,edits:[{start:0,end:packageSource.length,before:packageSource,after:packageNext}]});
const digest=value=>crypto.createHash('sha256').update(value).digest('hex');
const ledger={version:1,baseCommit:'445bebc',moved:moves.length,files:plan.map(({from,to,source,next,edits})=>({from,to,sha256:digest(source),afterSha256:digest(next),edits}))};
if(!process.argv.includes('--apply')){console.log(JSON.stringify({moved:moves.length,rewritten:plan.length,retainedHost:[...retainedHostServerFiles]},null,2));process.exit(0);}
for(const item of plan)if(fs.readFileSync(item.from,'utf8')!==item.source)throw Error('Changed source '+item.from);
for(const item of plan){fs.mkdirSync(path.dirname(item.to),{recursive:true});fs.writeFileSync(item.from,item.next);if(item.from!==item.to)fs.renameSync(item.from,item.to);}
fs.writeFileSync(ledgerPath,JSON.stringify(ledger,null,2)+'\n');
console.log(JSON.stringify({moved:moves.length,rewritten:plan.length,ledgerPath}));
