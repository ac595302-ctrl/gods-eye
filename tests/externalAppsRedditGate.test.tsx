import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import RedditWorkspace from '../src/features/external-apps/ui/RedditWorkspace';

const markup = renderToStaticMarkup(<RedditWorkspace active={false} />);
assert.match(markup, /Reddit workspace/);
assert.match(markup, /Inactive/);
assert.match(markup, /Connecting uses OAuth only/);
assert.match(markup, /only after you grant access and choose a Load action/);
assert.doesNotMatch(markup, /reddit-list-row|reddit-comment-node/);

const workspace = fs.readFileSync(path.resolve('src/features/external-apps/ui/index.tsx'), 'utf8');
// Every account tab is drawn from one list with one set of properties (19 Dec 2026).
assert.match(workspace, /PROVIDER_TABS: [\s\S]{0,240}\{ id: 'reddit', label: 'Reddit' \}/);
assert.match(workspace, /id: `external-apps-tab-\$\{id\}`, role: 'tab', 'aria-selected': shownTab === id/);
assert.match(workspace, /PROVIDER_TABS[\s\S]{0,200}\.map[\s\S]{0,1600}\{\.\.\.tabProps\(id\)\}/);
assert.match(workspace, /<RedditWorkspace active=\{activeTab === 'reddit'\}/);

console.log('Reddit workspace starts with no content and gates reads behind verified active access.');
