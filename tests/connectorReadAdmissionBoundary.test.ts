import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fetchFlashWireUpdates, isConnectedProviderWireEvent, prioritizeBackgroundAssessment, queueBackgroundAssessment } from '../src/features/external-apps/runtime/flashWireService';
import { useFlashWireStore, type WireEvent } from '../src/store/useFlashWireStore';

const previousFetch = globalThis.fetch;
const previousState = useFlashWireStore.getState();
const requests: string[] = [];
const gmailEvent: WireEvent = {
  id: 'gmail-explicit-read', title: 'Private mail fixture', summary: 'Fixture summary',
  source: 'Fixture sender', sourceType: 'email', url: 'https://mail.google.com/mail/u/0/#inbox/fixture', timestamp: Date.now(),
};
const xEvent: WireEvent = {
  id: 'x-explicit-read', title: 'Public X fixture', summary: 'Fixture summary',
  source: 'Fixture author', sourceType: 'twitter', url: 'https://x.com/i/web/status/123', timestamp: Date.now(),
};

try {
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    requests.push(url);
    if (url.startsWith('/api/integrations/gmail/messages?')) return Response.json({ events: [gmailEvent] });
    if (url.startsWith('/api/integrations/x/events?')) return Response.json({ events: [xEvent] });
    throw new Error(`Unexpected provider read: ${url}`);
  }) as typeof fetch;
  useFlashWireStore.setState((state) => ({
    events: [],
    connectedSources: {
      ...state.connectedSources,
      financial: false, opensecrets: false, email: true, twitter: true,
    },
    gmailToken: 'server-managed', xToken: 'server-managed',
  }));

  assert.equal(isConnectedProviderWireEvent(gmailEvent), true);
  assert.equal(isConnectedProviderWireEvent(xEvent), true);
  assert.equal(isConnectedProviderWireEvent({ ...xEvent, sourceType: 'financial' }), false,
    'public financial assessments retain their existing behavior');

  await fetchFlashWireUpdates();
  const accepted = useFlashWireStore.getState().events.filter((event) => [gmailEvent.id, xEvent.id].includes(event.id));
  assert.equal(accepted.length, 0, 'Flash Wire no longer admits connected-provider reads to its presentation cache');
  [gmailEvent, xEvent].forEach((event) => {
    assert.equal(event.aiAssessment, undefined);
    assert.equal(event.aiAssessmentStatus, undefined);
    queueBackgroundAssessment(event);
    prioritizeBackgroundAssessment(event);
  });
  await new Promise((resolve) => setTimeout(resolve, 30));
  [gmailEvent, xEvent].forEach((event) => {
    const current = useFlashWireStore.getState().events.find((item) => item.id === event.id);
    assert.equal(current?.aiAssessment, undefined, 'connected provider reads never begin implicit model assessment');
    assert.equal(current?.aiAssessmentStatus, undefined);
  });
  assert.equal(requests.length, 0, 'ordinary Flash Wire refresh never fetches Gmail or X, even with legacy toggles');

  const serviceSource = fs.readFileSync('src/features/external-apps/runtime/flashWireService.ts', 'utf8');
  assert.match(serviceSource, /currentEvent && !isConnectedProviderWireEvent\(currentEvent\)/,
    'queued stale connector events must also be rejected at the model/write boundary');
  const readerSource = fs.readFileSync('src/components/modals/GmailReaderModal.tsx', 'utf8');
  assert.doesNotMatch(readerSource, /queueWorldMemoryIngest|buildReaderWorldMemoryPacket/,
    'the old Gmail Reader must not preserve a second canonical admission path');
} finally {
  globalThis.fetch = previousFetch;
  useFlashWireStore.setState({
    ...previousState,
    connectedSources: { ...previousState.connectedSources },
  });
}

console.log('connectorReadAdmissionBoundary: Gmail/X reads do not implicitly assess or write memory');
