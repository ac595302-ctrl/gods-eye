import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import os from 'node:os';import {createEnvironmentFileStore} from '../src/features/settings/server/environmentFile';
import ts from 'typescript';import crypto from 'node:crypto';
const normalized=fs.readFileSync('src/features/settings/server/environmentFile.ts','utf8').replaceAll('input.directory()','runtimeEnvironmentDirectory()').replaceAll('...allowed,','...ALLOWED_CONFIG_KEYS,').replaceAll('environment[key]','process.env[key]');
const source=ts.createSourceFile('env.ts',normalized,ts.ScriptTarget.ES2022,true);const nodes:ts.Node[]=[];
const collect=(node:ts.Node)=>{if(ts.isFunctionDeclaration(node)&&['readLocalEnvFile','writeLocalEnvValues'].includes(node.name?.text||''))nodes.push(node);else if(ts.isVariableStatement(node)&&node.declarationList.declarations.some(value=>value.name.getText(source)==='quoteEnvValue'))nodes.push(node);else ts.forEachChild(node,collect);};collect(source);
const frozen=ts.createSourceFile('frozen.ts',nodes.map(node=>node.getText(source)).join('\n'),ts.ScriptTarget.ES2022,true),tokens:Array<[ts.SyntaxKind,string]>=[];
const walk=(node:ts.Node)=>{const children=node.getChildren(frozen);if(children.length)children.forEach(walk);else if(node.kind!==ts.SyntaxKind.EndOfFileToken)tokens.push([node.kind,node.getText(frozen)]);};walk(frozen);
assert.equal(crypto.createHash('sha256').update(JSON.stringify(tokens)).digest('hex'),'66314475391cf678d6804db05bb663f535cf7be4ee3efa7f02131c9da0fa02dc','Environment algorithms preserve independently captured original executable tokens after dependency-name normalization');
const root=fs.mkdtempSync(path.join(os.tmpdir(),'gods-eye-env-owner-'));const env:NodeJS.ProcessEnv={};
try{
 const file=path.join(root,'.env.local');fs.writeFileSync(file,'# Preserve comments\nOTHER_KEY="retained"\nMAPS="old"\n');
 const owner=createEnvironmentFileStore({directory:()=>root,allowedKeys:['MAPS'],environment:env});
 owner.writeLocalEnvValues({MAPS:'test-only-value\nwith-newline',OTHER_KEY:'must-not-replace',FORBIDDEN:'no'});
 const output=fs.readFileSync(file,'utf8');assert.ok(output.includes('# Preserve comments'));assert.ok(output.includes('OTHER_KEY="retained"'));assert.ok(!output.includes('FORBIDDEN'));assert.equal(env.MAPS,'test-only-value\nwith-newline');assert.equal(env.OTHER_KEY,undefined);assert.equal(fs.statSync(file).mode&0o777,0o600);assert.deepEqual(fs.readdirSync(root),['.env.local']);
}finally{fs.rmSync(root,{recursive:true,force:true});}
console.log('Feature-owned atomic environment persistence, allowlist, escaping, existing-line preservation and permissions passed.');
