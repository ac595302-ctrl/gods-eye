// Reproducible port-binding audit over the feature-data contracts and the DataPacketStore
// destination dispatcher. Run: node --import tsx scripts/auditDataPortBindings.ts [out.json]
// It reports declared contracts and which ports the dispatcher actually binds. It is not a
// runtime registry, and it does not describe the direct app-data adapter path.
import fs from 'node:fs';
import crypto from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {FEATURE_DATA_CONTRACTS} from '../src/platform/featureDataRegistry';

const anchors=['src/platform/featureDataRegistry.ts','src/platform/data-plane/server/dataPacketStore.ts','src/platform/data-plane/server/dataPacketRoutes.ts','src/server/bootstrap/mountFeatureRoutes.ts','src/platform/memory/adapter/appDataAdapter.ts','src/platform/memory/adapter/appDataReceiver.ts'];
const sha=(path:string)=>crypto.createHash('sha256').update(fs.readFileSync(path)).digest('hex');
const dispatcher=fs.readFileSync('src/platform/data-plane/server/dataPacketStore.ts','utf8');
const bound=new Set([...dispatcher.matchAll(/destination\.featureId !== '([-a-z0-9]+)' \|\| destination\.portId !== '([-a-z0-9]+)'/g)].map(match=>`${match[1]}:${match[2]}`));
// Who calls the recipe/packet HTTP API from outside its own server module?
const search=()=>{try{return execFileSync('rg',['-l','/api/data-packets','src','--glob','!src/platform/data-plane/server/**'],{encoding:'utf8'});}
 catch(error){if((error as {status?:number}).status===1)return '';throw error;}};// rg exits 1 when nothing matches
const clientCallers=search().trim().split('\n').filter(Boolean);
const commit=execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim();

const entries=FEATURE_DATA_CONTRACTS.flatMap(contract=>[...contract.inputPorts,...contract.outputPorts].map(port=>{
 const isBound=port.direction==='input'&&bound.has(`${contract.featureId}:${port.id}`);
 return {
  auditId:`GE-PORT-${contract.featureId}-${port.direction}-${port.id}`,
  featureId:contract.featureId,contractId:contract.id,contractVersion:contract.version,contractStatus:contract.status,contractHash:contract.contentHash,
  portId:port.id,direction:port.direction,label:port.label,schema:{id:port.schema.id,version:port.schema.version,...(port.schema.compatibleSchemaIds?{compatibleSchemaIds:port.schema.compatibleSchemaIds}:{})},packetKinds:port.acceptedPacketKinds,
  sensitivity:{allowed:port.sensitivity.allowed,default:port.sensitivity.default},permissions:port.requiredPermissionScopes,declaredActions:port.actions,
  dataPacketRuntime:port.direction==='output'
   ?'Recipe API accepts caller-supplied source records; no automatic feature source resolver in executeRecipe'
   :isBound?'Bound canonical destination dispatcher: generic app_data Memory projection'
   :'Default canonical dispatcher returns pending; no feature-specific target handler in this dispatcher',
  requiredTranslation:port.direction==='output'
   ?'Bind eligible canonical source/version reads and validated contributions from actual producer; user field configuration is permission-constrained'
   :isBound?'Versioned typed ingress/receipt, source revision, complete payload/originals, lifecycle and authorized fields'
   :'Bind canonical reader/subscriber or reviewed write receiver; preserve scope, versions, cancellation and withdrawal',
  qualification:'Source/contract inspected; native per-feature bidirectional translation NOT qualified; other existing Memory APIs are separate paths',
 };
}));

const result={
 schema:'gods-eye.data-port-binding-audit/v1',auditOnly:true,sourceCommit:commit,
 scope:'Existing feature-data contract and DataPacketStore recipe path ONLY. This is not a claim that other direct feature APIs lack Memory integration, nor a new runtime registry or working adapter.',
 contracts:FEATURE_DATA_CONTRACTS.length,ports:entries.length,boundDefaultInputDestinations:entries.filter(entry=>entry.dataPacketRuntime.startsWith('Bound')).length,
 recipeApiClientCallers:clientCallers,
 liveGiveReceivePath:clientCallers.length?undefined:'No client calls the recipe/packet API, so these ports are declared contracts, not a live data path. Feature give/receive runs through platform/memory/adapter (appDataAdapter write, appDataReceiver read, restore/withdraw) and the dedicated canonical owners.',
 sourceAnchors:anchors.map(path=>({path,sha256:sha(path)})),
 entries,
};
const out=process.argv[2];if(out)fs.writeFileSync(out,JSON.stringify(result,null,2)+'\n');
console.log(JSON.stringify({sourceCommit:commit,contracts:result.contracts,ports:result.ports,bound:result.boundDefaultInputDestinations,recipeApiClientCallers:clientCallers.length,out}));
