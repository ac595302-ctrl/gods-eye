import assert from 'node:assert/strict';
import {sportsProbabilityPresentation,sportsStartingStatus} from '../src/features/global-feed/runtime/sports/matchPresentation';
assert.equal(sportsProbabilityPresentation({source:'baseline',home:50,away:50}).available,false);
const records=sportsProbabilityPresentation({source:'record-model',home:57,away:43});assert.equal(records.available,true);assert.equal(records.estimated,true);assert.match(records.note,/not an observed probability/);
assert.equal(sportsProbabilityPresentation({source:'live-win-probability',home:57,away:43}).estimated,false);
assert.equal(sportsProbabilityPresentation({source:'score-final',home:100,away:0}).label,'Recorded final outcome');
assert.equal(sportsProbabilityPresentation({source:'unknown',home:50,away:50}).available,false);
assert.equal(sportsStartingStatus(undefined),'Starting status not supplied');assert.equal(sportsStartingStatus(true),'Provider-reported starter');assert.equal(sportsStartingStatus(false),'Provider-reported non-starter');assert.equal(sportsStartingStatus('true'),'Starting status not supplied');
console.log('Sports UI separates source probability, derived estimates, baseline absence, final outcomes and unknown starter flags.');
