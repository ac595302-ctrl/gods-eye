import assert from 'node:assert/strict';
import { passageCapture } from '../src/features/world-map/server/activity/providers';
import { passageProjection } from '../src/features/world-map/ui/components/OilPassageMarkers';

const {record} = passageCapture('2026-12-20T12:03:00.000Z');
const data = passageProjection({...record,state:'historical',history:[],objectId:'test',versionId:'1',sourceId:'2'})!;
assert.equal(data.items.length,8);
assert.equal(data.insight.bars!.rows.length,data.items.length);
const strait = data.items.find(item=>item.title==='Strait of Hormuz')!;
assert.equal(strait.info.objectId,'test');
assert.match(strait.detail,/20\.9 million barrels\/day · Jan–Jun 2025/);
assert.equal(strait.info.sourceUrl,record.source);
assert.equal(passageProjection(null),undefined);
