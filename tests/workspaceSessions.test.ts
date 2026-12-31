import assert from 'node:assert/strict';
import { activeWorkspaceSession, leaveWorkspaceSession, noteWorkspaceSession, openWorkspaceSession, readWorkspaceSessions, removeWorkspaceSession, renameWorkspaceSession, startWorkspaceSession, suggestedSessionName, WORKSPACE_SESSIONS_KEY } from '../src/platform/sessions/workspaceSessions';
import { namedSessions } from '../src/pages/launchNamedSessions';
import { NEURAL_WORKSPACES_STORAGE_KEY, readNeuralWorkspaceIndex, renameNeuralWorkspace } from '../src/features/neural-map/runtime/neuralWorkspaceIndex';

// A session the operator names keeps its name and where the work was left; nothing else.
const values = new Map<string, string>();
const storage = { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); } };
assert.equal(activeWorkspaceSession(storage), undefined);
const first = startWorkspaceSession('  Harbor   evidence ', storage, 1_000);
assert.equal(first.name, 'Harbor evidence'); assert.equal(activeWorkspaceSession(storage)?.id, first.id);
values.set(NEURAL_WORKSPACES_STORAGE_KEY, JSON.stringify({ activeId: 'm1', workspaces: [{ id: 'm1', name: 'Primary Map', scope: 'all' }, { id: 'm2', name: 'Other' }] }));
noteWorkspaceSession('/dashboard/neural-map', storage, 2_000);
assert.deepEqual(activeWorkspaceSession(storage), { id: first.id, name: 'Harbor evidence', startedAt: 1_000, lastAt: 2_000, route: '/dashboard/neural-map', target: { kind: 'map', workspaceId: 'm1' } });
noteWorkspaceSession('/dashboard/global-feed', storage, 3_000);
assert.equal(activeWorkspaceSession(storage)?.target, undefined, 'a screen without a saved selection is returned to by its route');
noteWorkspaceSession('https://elsewhere.example/', storage, 4_000); assert.equal(activeWorkspaceSession(storage)?.route, '/dashboard/global-feed', 'only app screens');

const named = suggestedSessionName(new Date(2026, 10, 30, 19, 0));
assert.match(named, /evening/);
const second = startWorkspaceSession('', storage, new Date(2026, 10, 30, 19, 0).getTime()); assert.equal(second.name, named, 'an empty name uses the suggestion');
assert.equal(startWorkspaceSession('', storage, new Date(2026, 10, 30, 20, 0).getTime()).name, named + ' · 2');
assert.equal(renameWorkspaceSession(first.id, 'Port of Baltimore', storage), true); assert.equal(renameWorkspaceSession(first.id, '   ', storage), false); assert.equal(renameWorkspaceSession('missing', 'x', storage), false);
assert.equal(openWorkspaceSession(first.id, storage, 9_000)?.name, 'Port of Baltimore'); assert.equal(activeWorkspaceSession(storage)?.lastAt, 9_000);
assert.deepEqual(namedSessions(storage).map(item => [item.kind, item.title, item.route]).at(-1), ['session', 'Port of Baltimore', '/dashboard/global-feed']);
leaveWorkspaceSession(storage); assert.equal(activeWorkspaceSession(storage), undefined); assert.equal(readWorkspaceSessions(storage).sessions.length, 3, 'leaving removes nothing');
openWorkspaceSession(second.id, storage); removeWorkspaceSession(second.id, storage); assert.equal(activeWorkspaceSession(storage), undefined); assert.equal(readWorkspaceSessions(storage).sessions.length, 2);
values.set(WORKSPACE_SESSIONS_KEY, '{"activeId":"x","sessions":[{"id":"nope","name":"Bad"},{"id":"11111111-1111-4111-8111-111111111111","name":"Good","route":"javascript:1"}]}');
assert.deepEqual(readWorkspaceSessions(storage).sessions.map(item => [item.name, item.route]), [['Good', '/dashboard']], 'stored values are checked');
assert.equal(renameNeuralWorkspace(storage, 'm1', ' Suez '), true); assert.equal(renameNeuralWorkspace(storage, 'gone', 'x'), false);
assert.deepEqual(readNeuralWorkspaceIndex(storage).workspaces.map(item => item.name), ['Suez', 'Other']); assert.equal(JSON.parse(values.get(NEURAL_WORKSPACES_STORAGE_KEY)!).workspaces[0].scope, 'all', 'the map itself is untouched');
console.log('Workspace session tests passed.');
