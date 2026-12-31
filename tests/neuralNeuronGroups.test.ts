import assert from 'node:assert/strict';
import { neuronGroups } from '../src/features/neural-map/ui/neuralLayoutSpacing';

// Two topics of similar size linked to each other stay two cells; their articles and events join them; an article
// linked through an event joins the event's topic; an unlinked record has no cell.
const links: Array<{ source: string; target: string }> = [];
for (let i = 0; i < 12; i++) links.push({ source: `a${i}`, target: 'Sports' });
for (let i = 0; i < 9; i++) links.push({ source: `b${i}`, target: 'Markets' });
links.push({ source: 'Sports', target: 'Markets' });
links.push({ source: 'event', target: 'Sports' }, { source: 'x1', target: 'event' }, { source: 'x2', target: 'event' });
const group = neuronGroups(links);
assert.equal(group.get('Sports'), 'Sports');
assert.equal(group.get('Markets'), 'Markets', 'a linked topic with similar links keeps its own cell');
assert.equal(group.get('a3'), 'Sports');
assert.equal(group.get('b5'), 'Markets');
assert.equal(group.get('event'), 'Sports', 'an event joins the topic with at least twice its links');
assert.equal(group.get('x1'), 'Sports', 'an article follows its event up to the topic');
assert.equal(group.get('loose'), undefined);
assert.equal(new Set(group.values()).size, 2);
console.log('Neural Map neuron cells: hubs, followers and similar linked topics passed.');
