import assert from 'node:assert/strict';
import { agentClock, timedAgent } from '../src/shared/agentTimes';
import type { ResearchAgentActivity } from '../src/shared/externalResearch';

// The experts of an answer on one clock (23 Dec 2026): the times are the moments the app heard, never guesses.
const agent = (state: ResearchAgentActivity['state'], over = {}): ResearchAgentActivity => ({ id: 'a', name: 'A', task: 'T', state, ...over }), at = (second: number) => new Date(Date.UTC(2026, 11, 23, 12, 0, second)).toISOString();
const queued = timedAgent(agent('queued'), undefined, at(0)); assert.equal(queued.startedAt, undefined, 'waiting is not working');
const running = timedAgent(agent('running'), queued, at(10)), later = timedAgent(agent('running', { summary: 'More' }), running, at(20)), done = timedAgent(agent('completed'), later, at(40)), again = timedAgent(agent('completed', { summary: 'Found' }), done, at(50));
assert.deepEqual([running.startedAt, later.startedAt, done.endedAt, again.endedAt, again.summary], [at(10), at(10), at(40), at(40), 'Found'], 'a later report changes the words, not the times');
const other: ResearchAgentActivity = { ...agent('running'), id: 'b', startedAt: at(30) };
const clock = agentClock([again, other, { ...agent('completed'), id: 'old' }], Date.parse(at(70)))!;
assert.deepEqual([clock.total, clock.rows.map((row) => [row.agent.id, row.from, row.width, row.ms])], [60_000, [['a', 0, 0.5, 30_000], ['b', 1 / 3, 2 / 3, 40_000]]]);
assert.equal(agentClock([agent('completed')], Date.now()), null, 'a chat from before has no clock');
console.log('Experts on one clock: start and end once, one scale, nothing guessed.');
