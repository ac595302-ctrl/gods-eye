import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { test } from 'node:test';
import type { ResearchEvent, ResearchRunRequest } from '../src/shared/externalResearch';

test('Research panel requires consent, sends only granted scope, and renders engine output as text', async () => {
  const dom = new JSDOM('<!doctype html><body><div id="root"></div></body>', { url: 'http://localhost/', pretendToBeVisual: true });
  // The panel measures with animation frames; the visual JSDOM window provides them.
  const previous = new Map(['window', 'document', 'HTMLElement', 'IS_REACT_ACT_ENVIRONMENT', 'requestAnimationFrame', 'cancelAnimationFrame'].map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  for (const [key, value] of Object.entries({ window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true, requestAnimationFrame: dom.window.requestAnimationFrame.bind(dom.window), cancelAnimationFrame: dom.window.cancelAnimationFrame.bind(dom.window) })) {
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  }
  const [{ createRoot }, { default: ResearchPanel }] = await Promise.all([
    import('react-dom/client'), import('../src/features/ask-ai/ui/research/ResearchPanel'),
  ]);
  const container = dom.window.document.getElementById('root')!;
  const root = createRoot(container);
  const requests: ResearchRunRequest[] = [];
  const uploads: string[] = [];
  const loginRequests: Array<{ engine: string; input?: { provider?: string; loginId?: string } }> = [];
  let engineDisabled = false;
  const openedSources: string[] = [];
  const events: ResearchEvent[] = [
    { type: 'trace', trace: { id: 'trace-1', tool: 'bounded search', summary: 'Retrieved two permitted items.', state: 'completed', itemCount: 2 } },
    { type: 'citation', citation: { id: 'C1', provider: 'gmail', mailboxKey: 'a'.repeat(64), remoteId: 'mail-1', title: 'Source email' } },
    { type: 'completed', runId: 'run-1', state: 'completed', answer: '## Findings\n1. Reviewed source. [C1]\n2. Unknown source stays text. [C99]\n\n```html\n<img src=x onerror=alert(1)>\n```' },
  ];
  const client = {
    async getEngines() {
      return { engines: [
        { id: 'codex' as const, installed: true, authenticated: true, disabled: engineDisabled, accountLabel: 'Test account', models: [{ id: 'model-a', name: 'Model A', efforts: ['low', 'high'], defaultEffort: 'high' }] },
        { id: 'opencode' as const, installed: false, authenticated: false, models: [] },
      ], scope: { gmail: { granted: true, labelIds: ['Label_team', 'INBOX'] }, x: { granted: true } } };
    },
    async login(engine: string, input?: { provider?: string; loginId?: string }) {
      loginRequests.push({ engine, input });
      return input?.loginId ? { status: 'completed' as const }
        : { status: 'pending' as const, loginId: 'native-login', url: 'https://chatgpt.com/oauth/codex/authorize?state=test' };
    },
    async cancelLogin() {},
    async uploadAttachment(file: File) { uploads.push(file.name); return { id: '69e0b6bf-e69f-40cb-a6ce-437c8b8eb8ba', name: file.name, size: file.size, mime: 'text/plain', kind: 'text' as const }; },
    async removeAttachment() {},
    async setEnabled(_engine: string, enabled: boolean) { engineDisabled = !enabled; },
    async run(request: ResearchRunRequest, _signal: AbortSignal, onEvent: (event: ResearchEvent) => void) {
      requests.push(request);
      if (!request.scope.providers.length) {
        onEvent({ type: 'completed', runId: 'chat-only', state: 'completed', answer: 'Chat without connected sources.' });
        return;
      }
      for (const event of events) onEvent(event);
    },
  };
  const settle = async () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
  const click = async (element: Element) => act(async () => { (element as HTMLElement).click(); });
  const button = (label: string) => {
    const found = [...container.querySelectorAll('button')].find((element) => element.textContent?.includes(label));
    assert.ok(found, `Expected button containing ${label}`);
    return found;
  };
  try {
    await act(async () => { root.render(React.createElement(ResearchPanel, { active: true, prefill: { sequence: 1, label: 'Operator · Fixture subject', text: 'A bounded email excerpt.' }, onClose() {}, onManageGrants() {}, onOpenCitation(citation) { openedSources.push(citation.remoteId); }, client })); });
    await settle();
    const settings = container.querySelector<HTMLElement>('#research-settings')!;
    assert.equal(settings.hidden, true, 'chat is primary and settings start collapsed');
    const question = container.querySelector<HTMLTextAreaElement>('textarea[aria-label="Research question"]')!;
    assert.ok(question);
    assert.equal(question.value, '', 'attached email does not replace the message draft');
    assert.strictEqual(dom.window.document.activeElement, question, 'source handoff focuses the editable message');
    assert.equal(question.placeholder, 'Ask about this source…');
    assert.ok(container.querySelector('[aria-label="Attached source context"]')?.textContent?.includes('Operator · Fixture subject'));
    await click(button('Summarize this'));
    assert.equal(question.value, 'Summarize this', 'suggested question fills only an empty draft and never sends');
    await click(container.querySelector('[aria-label="Research settings"]')!);
    assert.equal(settings.hidden, false);
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLTextAreaElement.prototype, 'value')?.set;
      setter?.call(question, 'Compare the approved source snippets');
      question.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    });
    const run = button('Run research') as HTMLButtonElement;
    assert.equal(run.disabled, false, 'chat processing is ready by default');
    const providerChecks = [...container.querySelectorAll<HTMLInputElement>('.research-provider-choice input')];
    assert.equal(providerChecks.length, 2);
    const gmailCheck = providerChecks.find((input) => input.closest('label')?.textContent?.includes('Gmail'))!;
    assert.equal(gmailCheck.checked, true, 'connected Gmail is ready for mailbox search from the first message');
    const labelSelect = container.querySelector<HTMLSelectElement>('select[aria-label="Approved Gmail label"]')!;
    assert.equal(labelSelect.value, '', 'all mail is the interactive default');
    assert.deepEqual([...labelSelect.options].map((option) => option.value).filter(Boolean), ['Label_team']);
    await act(async () => { labelSelect.value = 'Label_team'; labelSelect.dispatchEvent(new dom.window.Event('change', { bubbles: true })); });
    const consent = container.querySelector<HTMLInputElement>('.research-media-setting input')!;
    await click(consent);
    assert.equal(run.disabled, true, 'operator opt-out blocks a run');
    await click(consent);
    await click(container.querySelector('[aria-label="Close research settings"]')!);
    assert.equal(settings.hidden, true);
    assert.equal((button('Run research') as HTMLButtonElement).disabled, false);
    await click(button('Run research'));
    await settle();
    assert.equal(requests.length, 1);
    assert.deepEqual(requests[0]?.attachedContext, { label: 'Operator · Fixture subject', text: 'A bounded email excerpt.' });
    assert.equal(container.querySelector('[aria-label="Attached source context"]'), null, 'source card clears after submission');
    assert.deepEqual(requests[0]?.scope.providers, ['gmail', 'x']);
    assert.equal(requests[0]?.scope.gmailLabel, 'Label_team');
    assert.equal(requests[0]?.scope.allowExternalProcessing, true);
    assert.equal(requests[0]?.effort, 'high');
    assert.equal(Object.hasOwn(requests[0]!, 'includeBody'), false);
    assert.ok(requests[0]?.requestKey.startsWith('research:'));
    assert.ok(container.textContent?.includes('<img src=x onerror=alert(1)>'));
    assert.equal(container.querySelector('img'), null, 'untrusted output never becomes HTML');
    assert.ok(container.querySelector('.research-code-block pre code'));
    assert.ok(container.querySelector('.research-answer-markdown ol'));
    assert.equal(container.querySelectorAll('.research-inline-citation').length, 1, 'only known IDs become clickable citations');
    assert.ok(container.textContent?.includes('[C99]'));
    await click(container.querySelector('.research-inline-citation')!);
    assert.deepEqual(openedSources, ['mail-1']);
    // Steps live inside the run card and stay closed until asked for (no separate activity list).
    assert.equal(container.querySelector('.research-activity-details'), null, 'no separate activity list');
    assert.equal(container.querySelector('[aria-label="Research tool activity"]'), null, 'trace stays collapsed');
    // One row closes the answer: its sources, its time with every step, and Copy (owner, 22 Dec 2026).
    const end = container.querySelector('.research-end')!;
    assert.deepEqual([...end.querySelectorAll<HTMLButtonElement>(':scope .research-end-button')].map(button => button.textContent?.replace(/^[<\d][^·]*(?= ·)/, 'time')), ['1 source', 'time · 1 step', 'Copy']);
    const log = end.querySelector<HTMLButtonElement>('.research-run-took')!;
    assert.ok(log.getAttribute('aria-label')?.startsWith('All steps and sources'));
    await click(log);
    assert.ok(container.querySelector('[data-testid="research-run-details"] [aria-label="Research tool activity"]'));
    // A retrieved source is not a cited one: the details say how many of each, and list only what the answer does not cite.
    const runDetails = container.querySelector('[data-testid="research-run-details"]')!;
    assert.deepEqual([...runDetails.querySelectorAll('.research-citations h4')], [], 'the cited source stands in the Sources list, not twice');
    assert.ok(runDetails.querySelector('.research-run-line')?.textContent?.includes('1 source retrieved, 1 cited · 1 step'));
    // The same button opens and closes everything the run has, and keeps the keyboard focus.
    assert.ok(log.getAttribute('aria-label')?.startsWith('Hide details'));
    assert.equal(log.getAttribute('aria-expanded'), 'true');
    log.focus();
    await click(log);
    assert.equal(document.activeElement, log, 'focus stays on the same control');
    assert.equal(container.querySelector('[data-testid="research-run-details"]'), null, 'the details close');
    assert.ok(log.getAttribute('aria-label')?.startsWith('All steps and sources'));
    const card = container.querySelector('[data-testid="research-run-card"]')!;
    assert.equal(card.tagName, 'SECTION');assert.ok(card.getAttribute('aria-label')?.endsWith(' run'), 'the finished run is still a labelled region');
    await click(log);
    assert.ok(container.querySelector('[data-testid="research-run-details"]'));
    // A closed list of sources is not in the page (26 Dec 2026: an investigation with hundreds made every key press slow).
    assert.equal(container.querySelector('[aria-label="Research sources"]'), null, 'a closed source list draws no rows');
    const sourcesLine = container.querySelector('.research-sources-section .research-end-button')!;
    assert.equal(sourcesLine.getAttribute('aria-expanded'), 'false');
    await click(sourcesLine);
    assert.ok(container.querySelector('[aria-label="Research sources"]'), 'it draws its rows once it is opened');
    assert.equal(container.querySelector('.research-outcome-completed')?.textContent, 'Completed');
    assert.ok(!container.textContent?.includes('Visual previews require a click'));
    await click(container.querySelector('[aria-label="Model and reasoning picker"]')!);
    assert.equal(settings.hidden, true, 'model and reasoning stay in one composer popover');
    assert.ok(document.querySelector('[aria-label="Reasoning level"]'));
    assert.equal(document.querySelector('.research-reasoning-caption'), null, 'compact reasoning card omits the supported-levels caption');
    assert.equal(document.body.textContent?.includes('supported levels'), false);
    assert.equal(document.querySelector('[aria-label="Available models"]'), null, 'main card is reasoning first, without the model-list clutter');
    await click(document.querySelector('[aria-label="Choose model"]')!);
    assert.ok(document.querySelector('[aria-label="Find research model"]'), 'click model name opens the secondary list');
    await click(document.querySelector('.research-quick-option')!);
    assert.ok(document.querySelector('[aria-label="Reasoning level"]'), 'selecting a model returns to reasoning');
    assert.equal(document.querySelector('[aria-label="Available models"]'), null);
    await click(document.querySelector('[aria-label="Close picker"]')!);
    await click(container.querySelector('[aria-label="Add files and harness features"]')!);
    assert.ok(container.querySelector('[aria-label="Add to research"]')?.textContent?.includes('Several agents'));
    await click(container.querySelector('[aria-label="Add files and harness features"]')!);
    assert.equal(container.querySelector('[aria-label="Add to research"]'), null, 'the same button closes the menu');
    const fileInput = container.querySelector<HTMLInputElement>('[aria-label="Attach research files"]')!;
    await act(async () => { Object.defineProperty(fileInput, 'files', { configurable: true, value: [new dom.window.File(['Attached evidence'], 'evidence.md', { type: 'text/plain' })] }); fileInput.dispatchEvent(new dom.window.Event('change', { bubbles: true })); });
    await settle();
    assert.deepEqual(uploads, ['evidence.md']);
    assert.ok(container.querySelector('[aria-label="Attached files"]')?.textContent?.includes('evidence.md'));
    await click(container.querySelector('[aria-label="Sources picker"]')!);
    for (const input of container.querySelectorAll<HTMLInputElement>('.research-quick-source input')) {
      if (input.checked) await click(input);
    }
    await click(container.querySelector('[aria-label="Close picker"]')!);
    await act(async () => {
      Object.getOwnPropertyDescriptor(dom.window.HTMLTextAreaElement.prototype, 'value')?.set?.call(question, 'Hello without any sources');
      question.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    });
    assert.equal((button('Run research') as HTMLButtonElement).disabled, false, 'source-free chat works after consent');
    await click(button('Run research'));
    await settle();
    assert.deepEqual(requests[1]?.scope.providers, []);
    assert.equal(requests[1]?.historyMailboxKey, 'a'.repeat(64), 'scope remains checked even after disabling new searches');
    assert.deepEqual(requests[1]?.attachmentIds, ['69e0b6bf-e69f-40cb-a6ce-437c8b8eb8ba'], 'uploaded file IDs travel separately from the question');
    assert.equal(requests[1]?.question, 'Hello without any sources');
    assert.equal(container.querySelector('[aria-label="Attached files"]'), null, 'sent attachment clears from composer');
    assert.ok(container.textContent?.includes('Chat without connected sources.'));
    await click(container.querySelector('[aria-label="Research settings"]')!);
    await click(button('Engine'));
    await click(button('Sign in again'));
    await settle();
    assert.equal(container.querySelector<HTMLAnchorElement>('.research-auth-link')?.hostname, 'chatgpt.com');
    await click(button('Check sign-in'));
    await settle();
    assert.equal(loginRequests[1]?.input?.provider, undefined, 'Codex continuation must not send an OpenCode provider id');
    assert.equal(loginRequests[1]?.input?.loginId, 'native-login');
    await click(button('Disconnect from this app'));
    await settle();
    assert.equal(engineDisabled, true);
    assert.equal(consent.checked, true, 'processing preference remains ready while the disconnected engine cannot run');
    await click(button('Connect engine'));
    await settle();
    assert.equal(engineDisabled, false);
    await act(async () => {
      const engine = container.querySelector<HTMLSelectElement>('select[aria-label="Research engine"]')!;
      engine.value = 'opencode';
      engine.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    });
    assert.equal(consent.checked, true, 'switching engines preserves the operator processing preference');
    assert.ok(container.querySelector('.research-assistant-label')?.textContent?.includes('Codex'), 'past replies retain their original engine attribution');
    const draftBeforeImport = question.value;
    const importedFile = new dom.window.File(['Gmail attachment content'], 'gmail-brief.txt', { type: 'text/plain' });
    const importedPrefill = { sequence: 2, label: 'Gmail attachment · gmail-brief.txt', text: '', file: importedFile };
    await act(async () => { root.render(React.createElement(ResearchPanel, { active: true, prefill: importedPrefill, onClose() {}, onManageGrants() {}, onOpenCitation() {}, client })); });
    await settle();
    assert.deepEqual(uploads, ['evidence.md', 'gmail-brief.txt'], 'explicit Gmail import uses the normal staged-file upload');
    assert.ok(container.querySelector('[aria-label="Attached files"]')?.textContent?.includes('gmail-brief.txt'));
    assert.equal(question.value, draftBeforeImport, 'import does not replace the typed message');
    await act(async () => { root.render(React.createElement(ResearchPanel, { active: true, prefill: importedPrefill, onClose() {}, onManageGrants() {}, onOpenCitation() {}, client })); });
    assert.deepEqual(uploads, ['evidence.md', 'gmail-brief.txt'], 'rerender does not upload the same Gmail part twice');
  } finally {
    await act(async () => root.unmount());
    dom.window.close();
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
});
