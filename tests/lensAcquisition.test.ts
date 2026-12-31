import assert from 'node:assert/strict';
import {lensAddressKey,lensEditionKey,lensFindingKey,type LensAcquisition,type LensOwnerWitness} from '../src/features/lens/server/lensAcquisition';
const h='a'.repeat(64),url='https://example.test/a?edition=1';
const a:LensAcquisition={version:1,sha256:h,bytes:98,origin:{kind:'original',originalId:'O'},association:{objectId:'A',sourceId:'S'}};
const b:LensAcquisition={...a,association:{objectId:'B',sourceId:'P'}};
const publicUrl:LensAcquisition={version:1,sha256:h,bytes:98,origin:{kind:'url',requested:lensAddressKey(url),final:lensAddressKey('https://cdn.test/image')}};
assert.equal(new Set([a,b,publicUrl,{...a,association:undefined},{...a,origin:{kind:'upload' as const},association:undefined}].map(lensFindingKey)).size,5);
assert.notEqual(lensAddressKey(url),lensAddressKey(url+'0'));
assert.equal(lensAddressKey(url),lensAddressKey(url+'#part'));
assert.throws(()=>lensAddressKey('https://u:p@example.test/'));
const live:LensOwnerWitness={parent:{objectId:'A',revision:2,sources:[{sourceId:'S',version:h},{sourceId:'T',version:h}]},
 sourceProofs:['S','T'].map(sourceId=>({sourceId,generation:2,policyRevision:'edition1',grantDigest:h}))};
const edition=lensEditionKey(a,live);
assert.equal(edition,lensEditionKey(a,{...live,sourceProofs:[...live.sourceProofs].reverse(),parent:{...live.parent,sources:[...live.parent.sources].reverse()}}));
assert.throws(()=>lensEditionKey(b,live));
assert.throws(()=>lensEditionKey(a));
assert.throws(()=>lensEditionKey(a,{...live,sourceProofs:live.sourceProofs.slice(1)}));
for(const change of [{generation:3},{policyRevision:'edition2'},{grantDigest:'b'.repeat(64)}]){
 assert.notEqual(edition,lensEditionKey(a,{...live,sourceProofs:[live.sourceProofs[0],{...live.sourceProofs[1],...change}]}));
}
assert.notEqual(edition,lensEditionKey(a,{...live,parent:{...live.parent,revision:3}}));
