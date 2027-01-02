import { registerHooks } from 'node:module';
registerHooks({ load(url, context, next) { return url.endsWith('.css') ? { format: 'module', source: '', shortCircuit: true } : next(url, context); } });
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { JSDOM } from 'jsdom';
import {notifyConnectorChange} from '../src/platform/connectorChanges';
const {default: XWorkspace} = await import('../src/features/external-apps/ui/XWorkspace');
import type { ExternalAppsClient, XPost } from '../src/features/external-apps/ui/client';

const dom = new JSDOM('<!doctype html><body><div id="root"></div></body>', { url: 'http://localhost:3000/', pretendToBeVisual: true });
const keys = ['window', 'document', 'HTMLElement', 'IS_REACT_ACT_ENVIRONMENT'] as const;
const previous = new Map(keys.map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
for (const [key, value] of Object.entries({ window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true })) {
  Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
}

const posts: XPost[] = [
  { id: 'fixture-1', text: 'First fixture post', textTruncated: false, url: 'https://x.com/fixture/status/fixture-1', author: { name: 'Fixture Desk', username: 'fixture' },
    hashtags: [], links: [], references: [], media: [] },
  { id: 'fixture-2', text: 'Second fixture post', textTruncated: false, url: 'https://x.com/fixture/status/fixture-2', author: { name: 'Second Desk', username: 'second' },
    hashtags: [], links: [], references: [], media: [] },
];
let citationReads = 0;
let timelineReads = 0;
let mentionsReads = 0;
let searchReads = 0;
let evidenceReads = 0;
let evidenceSaves = 0;
let settingsWrites = 0;
let readsEnabled = true;
let failTimelineRead = false;
const client = {
  xStatus: async () => ({ connected: true, readRevision: 'b'.repeat(64), username: 'fixture-account' }),
  xReadSettings: async () => ({ readEnabled: readsEnabled, followingEnabled: readsEnabled, readRevision: 'b'.repeat(64) }),
  setXReadsEnabled: async (enabled: boolean) => {
    settingsWrites += 1;
    readsEnabled = enabled;
    return { readEnabled: enabled, followingEnabled: enabled };
  },
  xPost: async () => { citationReads += 1; return {post:posts[0], warnings:[]}; },
  xTimeline: async () => {
    timelineReads += 1;
    if (failTimelineRead) throw Object.assign(new Error('The fixture account tier denies the timeline.'), { code: 'tier_denied' });
    return { posts, pagination: {}, warnings: [] };
  },
  xMentions: async () => { mentionsReads += 1; return { posts, pagination: {}, warnings: [] }; },
  xSearch: async () => { searchReads += 1; return { posts, pagination: {}, warnings: [] }; },
  previewXEvidence: async () => { evidenceReads += 1; throw new Error('Unexpected evidence preview in navigation fixture.'); },
  saveXEvidence: async () => { evidenceSaves += 1; throw new Error('Unexpected evidence save in navigation fixture.'); },
} as unknown as ExternalAppsClient;

const container = dom.window.document.getElementById('root');
assert.ok(container);
const root = createRoot(container);
const settle = async () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); await Promise.resolve(); });

try {
  await act(async () => { root.render(<XWorkspace client={client} active gatewayMounted />); });
  await settle();
  const tools = container.querySelector<HTMLButtonElement>('button[aria-expanded="false"]');
  assert.equal(tools?.textContent, 'Account tools');
  assert.doesNotMatch(container.textContent || '', /Load home timeline/);
  await act(async () => { tools!.click(); });
  assert.equal(timelineReads, 0, 'mounting and status checks never load provider posts');
  assert.ok(container.querySelector('.external-workspace > h2.sr-only'), 'X keeps an always-accessible screen-reader heading without adding a visible repeated title');
  const initialAccessDetails = container.querySelector<HTMLDetailsElement>('details[aria-label="X read access settings"]');
  assert.ok(initialAccessDetails);
  assert.equal(initialAccessDetails.open, false, 'enabled access settings stay compact by default');
  assert.match(initialAccessDetails.textContent || '', /only after you choose Load\. Opening a post does not save it/);
  assert.equal([...container.querySelectorAll('summary')].some((summary) => summary.textContent?.includes('Read policy and API-tier limits')), false,
    'policy prose is folded into the single connected-case access disclosure');

  const tab = (view: string) => {
    const element = container.querySelector<HTMLButtonElement>(`[role="tab"][data-x-view="${view}"]`);
    assert.ok(element, `Expected the ${view} tab.`);
    return element;
  };
  const pressTabKey = async (view: string, key: string) => {
    const element = tab(view);
    element.focus();
    await act(async () => { element.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key, bubbles: true })); });
    await settle();
  };
  assert.equal(tab('timeline').tabIndex, 0);
  assert.equal(tab('mentions').tabIndex, -1);
  await pressTabKey('timeline', 'ArrowRight');
  assert.equal(dom.window.document.activeElement, tab('mentions'));
  assert.equal(tab('mentions').getAttribute('aria-selected'), 'true');
  await pressTabKey('mentions', 'ArrowLeft');
  assert.equal(dom.window.document.activeElement, tab('timeline'), 'ArrowLeft wraps to the prior tab');
  await pressTabKey('timeline', 'End');
  assert.equal(dom.window.document.activeElement, tab('search'));
  assert.equal(tab('search').getAttribute('aria-selected'), 'true');
  await pressTabKey('search', 'Home');
  assert.equal(dom.window.document.activeElement, tab('timeline'));
  assert.equal(timelineReads, 0, 'arrow, Home, and End navigation never loads timeline posts');
  assert.equal(mentionsReads, 0, 'arrow, Home, and End navigation never loads mentions');
  assert.equal(searchReads, 0, 'arrow, Home, and End navigation never performs a search');

  const load = [...container.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent?.includes('Load home timeline'));
  assert.ok(load);
  await act(async () => { load.click(); });
  await settle();
  assert.equal(timelineReads, 1, 'the explicit Load action is the only timeline read');

  const body = container.querySelector<HTMLElement>('.external-provider-body');
  const list = container.querySelector<HTMLElement>('.external-provider-list .custom-scrollbar');
  const detail = container.querySelector<HTMLElement>('aside[aria-label="Selected X post details"]');
  assert.ok(body && list && detail);
  assert.equal(body.dataset.detailOpen, 'false', 'auto-selecting the first post does not open the compact detail pane');
  assert.match(detail.textContent || '', /First fixture post/);

  const rows = [...container.querySelectorAll<HTMLButtonElement>('.external-list-row')];
  assert.equal(rows.length, 2);
  assert.equal(rows[0]?.getAttribute('aria-pressed'), 'true', 'the first result remains selected on load');
  list.scrollTop = 83;
  rows[1]?.focus();
  await act(async () => { rows[1]?.click(); });
  await settle();
  assert.equal(body.dataset.detailOpen, 'true', 'an explicit row click opens the detail pane');
  assert.equal(rows[1]?.getAttribute('aria-pressed'), 'true');
  assert.match(detail.textContent || '', /Second fixture post/);

  const back = [...detail.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent?.includes('Back to posts'));
  assert.ok(back);
  await act(async () => { back.click(); });
  await settle();
  assert.equal(body.dataset.detailOpen, 'false', 'Back returns to the list without clearing selection');
  assert.equal(rows[1]?.getAttribute('aria-pressed'), 'true');
  assert.equal(list.scrollTop, 83, 'Back retains the list scroll position');
  assert.equal(timelineReads, 1, 'opening and closing the pane do not fetch again');
  assert.equal(mentionsReads, 0);
  assert.equal(searchReads, 0);
  assert.equal(evidenceReads, 0, 'navigation never requests an evidence preview');
  assert.equal(evidenceSaves, 0, 'navigation never saves evidence');

  rows[1]?.focus();
  await act(async () => { rows[1]?.click(); });
  await settle();
  const accessDetails = container.querySelector<HTMLDetailsElement>('details[aria-label="X read access settings"]');
  assert.ok(accessDetails);
  accessDetails.open = true;
  const readSwitch = container.querySelector<HTMLButtonElement>('button[role="switch"][aria-label="X read access"]');
  assert.ok(readSwitch);
  await act(async () => { readSwitch.click(); });
  await settle();
  assert.equal(container.querySelector('.external-provider-body'), null, 'post data is removed when read permission is cleared');
  assert.equal(accessDetails.open, true, 'the off-state settings disclosure opens so the enable control is discoverable');
  assert.equal(settingsWrites, 1, 'only the explicit permission action updates settings');
  assert.equal(timelineReads, 1, 'permission clearing does not trigger another provider read');
  assert.equal(mentionsReads, 0);
  assert.equal(searchReads, 0);
  assert.equal(evidenceReads, 0);
  assert.equal(evidenceSaves, 0);

  await act(async () => { readSwitch.click(); });
  const confirmEnable = [...container.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent?.includes('Confirm X read access'));
  assert.ok(confirmEnable, 'enabling read access still requires the explicit confirmation step');
  assert.equal(accessDetails.open, true, 'the disclosure remains open while enablement awaits confirmation');
  assert.equal(settingsWrites, 1, 'requesting confirmation alone does not change permissions');
  await act(async () => { confirmEnable.click(); });
  await settle();
  const restoredBody = container.querySelector<HTMLElement>('.external-provider-body');
  assert.ok(restoredBody);
  assert.equal(restoredBody.dataset.detailOpen, 'false', 'returning to the reader starts in the list view');
  assert.equal(timelineReads, 1, 'enabling read access does not automatically request posts');
  assert.equal(mentionsReads, 0);
  assert.equal(searchReads, 0);
  assert.equal(evidenceReads, 0);
  assert.equal(evidenceSaves, 0);

  failTimelineRead = true;
  const retryLoad = [...container.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent?.includes('Load home timeline'));
  assert.ok(retryLoad);
  await act(async () => { retryLoad.click(); });
  await settle();
  assert.equal(timelineReads, 2, 'the fixture tier error follows one explicit Load action');
  assert.equal(accessDetails.open, true, 'read errors also expose the access and API-tier explanation');
  assert.match(container.textContent || '', /X does not allow this for your account/);
  assert.equal(mentionsReads, 0);
  assert.equal(searchReads, 0);
  assert.equal(evidenceReads, 0);
  assert.equal(evidenceSaves, 0);

  // A citation queued while the old account is unavailable must not become
  // a paid read on a newly connected account.
  await act(async () => { root.render(<XWorkspace client={client} active={false} gatewayMounted
    openResearchItem={{id:'old-fixture',sequence:1}} />); });
  await settle();
  await act(async () => { notifyConnectorChange('x'); });
  await act(async () => { root.render(<XWorkspace client={client} active gatewayMounted connectionRevision={1}/>); });
  await settle();
  assert.equal(citationReads,0,'no automatic citation replay across accounts');
} finally {
  await act(async () => { root.unmount(); });
  dom.window.close();
  for (const [key, descriptor] of previous) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
}

console.log('X pane navigation keeps selection and scroll, and does not add reads or evidence saves.');
