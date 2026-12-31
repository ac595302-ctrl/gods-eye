import fs from 'node:fs';
import ts from 'typescript';
const files=['googleOAuthFlow','oauthSecurity','serverFeatureExtractionParity','unifiedMemoryPerfGuards','phase0RuntimeServer','httpRequestLifetime','residualServerCompositionParity','unifiedNewsFeedPageOrdering'];
for(const name of files){
  const file='tests/'+name+'.test.ts',source=fs.readFileSync(file,'utf8'),ast=ts.createSourceFile(file,source,ts.ScriptTarget.Latest,true),edits=[];
  const visit=node=>{if(ts.isCallExpression(node)&&/^(?:fs\.)?read(?:FileSync)?$/.test(node.expression.getText(ast))&&node.arguments[0]?.getText(ast).includes('src/server/bootstrap/application.ts'))edits.push({start:node.getStart(ast),end:node.end});else ts.forEachChild(node,visit);};visit(ast);
  if(!edits.length)throw Error('Expected direct bootstrap source check '+file);
  let next=source;for(const edit of edits.sort((a,b)=>b.start-a.start))next=next.slice(0,edit.start)+'readBootstrapComposition()'+next.slice(edit.end);
  next="import {readBootstrapComposition} from './bootstrapComposition';\n"+next;
  fs.writeFileSync(file,next);
}
console.log('Repointed eight source inspections through exact composition reconstitution; frozen assertions unchanged.');
