import assert from 'node:assert/strict';
import { practiseBeside, practiseDrawings } from '../desktop/release/practiseDrawings.mjs';

// The walk that prepares a new build's drawings is a help: it never runs beside another copy of the app, runs in a process
// of its own (an install keeps its process busy for minutes) and always answers with one line.
await assert.rejects(practiseDrawings('/nowhere/Fixture.app', 'Fixture', { running: () => [1] }), /another copy of the app is running/);
const turns = setInterval(() => {}, 5), line = practiseBeside('/nowhere/Fixture.app', 'No Such Fixture Build');
const until = Date.now() + 300; while (Date.now() < until); // the installing process is busy
assert.match(await line, /^drawings not practised: ./);
clearInterval(turns);
console.log('practiseDrawings ok');
