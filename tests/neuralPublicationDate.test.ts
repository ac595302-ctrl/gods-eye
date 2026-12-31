import {neuralNodeCaption} from '../src/features/neural-map/ui/neuralNodeCaption';
import assert from 'node:assert/strict';
import {neuralPublicationDate} from '../src/features/neural-map/ui/neuralPublicationDate';
const day=neuralPublicationDate('2024-08-14')!;assert.equal(day.dateTime,'2024-08-14');assert.equal(day.dayOnly,true);assert.doesNotMatch(day.label,/00:00/);assert.match(day.label,/2024/);
const zoned=neuralPublicationDate('2024-08-14T15:30:00+02:00')!;assert.equal(zoned.dayOnly,false);assert.equal(zoned.dateTime,'2024-08-14T13:30:00.000Z');assert.match(zoned.label,/13:30/);
for(const raw of ['2024-02-30','not a date','',null,undefined])assert.equal(neuralPublicationDate(raw),undefined);
console.log('Publication labels preserve day precision and display recorded clocks in UTC.');

assert.equal(neuralNodeCaption({id:'source',name:'Compact…',entity:{metadata:{worldMemoryRawLabel:'Complete retained source title'}}}),'Complete retained source title');assert.equal(neuralNodeCaption({id:'source',name:'Fallback title'}),'Fallback title');

assert.equal(neuralNodeCaption({id:'article',entity:{metadata:{worldMemoryRawLabel:'<![CDATA[ Ship&#039;s arrival ]]>'}}}),'Ship’s arrival'.replace('’',"'"),'retained publisher markup is decoded for readable captions');
