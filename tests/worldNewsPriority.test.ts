import assert from 'node:assert/strict';
import {classifyPriority} from '../src/features/world-map/runtime/geographic-data/newsGeoExtraction';

// Words that merely contain a term are ordinary news.
for(const text of ["Faith traditions that shape how Filipinos observe All Souls' Day",'Oliver delivers an award toward a warm welcome','Believers relive a firefighter tribute','The fireplace software delivers','Warner wins','Under-fire Crystal Palace boss says he will not give up','Coach under fire after loss']){
 assert.equal(classifyPriority(text,'news-feed' as any),'normal',text);
}
// The terms themselves still count, in any common form.
for(const text of ['Missile hits a port','Earthquake shakes the coast','Live updates: protests in Paris','Breaking: court rules','Air strikes reported','Floods force evacuations','War enters a new phase']){
 assert.equal(classifyPriority(text,'news-feed' as any),'breaking',text);
}
assert.equal(classifyPriority('Ordinary report','flash-wire' as any),'high');
assert.equal(classifyPriority('Team completes a signing','sports-feed' as any),'high');
assert.equal(classifyPriority('Star striker fires winner in cup final','sports-feed' as any),'high','sports keywords are not breaking');
assert.equal(classifyPriority('Singer laughs off child support claims He spoke after the attacks','news-feed' as any,'Singer laughs off child support claims'),'normal','a word in the summary makes no story breaking');
console.log('Breaking news matches whole words only.');
