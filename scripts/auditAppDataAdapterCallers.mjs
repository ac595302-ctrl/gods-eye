import fs from 'node:fs';
import {execFileSync} from 'node:child_process';
import ts from 'typescript';
const calls=[];
for(const file of execFileSync('rg',['--files','src'],{encoding:'utf8'}).trim().split('\n').filter(name=>/\.tsx?$/.test(name))){
 const source=ts.createSourceFile(file,fs.readFileSync(file,'utf8'),ts.ScriptTarget.Latest,true);
 const property=(object,name)=>ts.isObjectLiteralExpression(object)?object.properties.find(value=>ts.isPropertyAssignment(value)&&value.name.getText(source).replace(/['"]/g,'')===name)?.initializer?.getText(source):undefined;
 function visit(node){
  if(ts.isCallExpression(node)){
   const name=ts.isIdentifier(node.expression)?node.expression.text:ts.isPropertyAccessExpression(node.expression)?node.expression.name.text:'';
   if(['addAppData','useAppSession'].includes(name)){
    const args=node.arguments;
    calls.push({file,line:source.getLineAndCharacterOfPosition(node.getStart()).line+1,call:name,feature:args[0]?.getText(source),type:args[1]?property(args[1],'type'):undefined,scope:args[1]?property(args[1],'scope'):undefined,options:args[2]?.getText(source)||'default',status:'source-traced to common adapter; host-specific end-to-end qualification is not implied'});
   }
  }
  ts.forEachChild(node,visit);
 }
 visit(source);
}
const result={schema:'godseye-app-data-adapter-callers/v1',sourceCommit:execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim(),scope:'addAppData + useAppSession only; NOT all 57 retained-research paths or an exhaustive app audit',counts:{calls:calls.length,files:new Set(calls.map(row=>row.file)).size,byCall:Object.fromEntries(['addAppData','useAppSession'].map(call=>[call,{calls:calls.filter(row=>row.call===call).length,files:new Set(calls.filter(row=>row.call===call).map(row=>row.file)).size}]))},lifecycle:{write:'addAppData → admission bounds/stable ID → planAppMemoryWrite → existing encrypted delivery journal → ingest-v2 → atomic retained source/original/canonical source record',workingState:'session/configuration/transport stays operational; dedicated canonical-owner lanes remain explicitly delegated',read:'Unified Files/map picker use canonical catalog/inspector. Feature-specific saved drawers and context consumers still read compatibility state and remain migration work.',remove:'Compatibility cache/exported-copy eviction does not withdraw research. Canonical Memory source actions own withdrawal/restore.',limits:'Reader analysis, market aliases, automation fan-out identities and all other direct stores require their dedicated adapters; this inventory does not assert parity.'},calls};
const out=process.argv[2];if(out)fs.writeFileSync(out,JSON.stringify(result,null,2)+'\n');
console.log(JSON.stringify({scope:result.scope,counts:result.counts,out}));
