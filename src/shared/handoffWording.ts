import type { UniversalHandoffDestination, UniversalHandoffIntent } from './universalHandoff';

/** One wording for Open in / Send to / Refine with in every feature (owner, 23 Nov 2026: "Send to / Open in working the
 * same way in every feature"). The shared Handoff menu and the news Send reporting dialog both read these labels, so
 * a destination has the same name wherever a record is sent from. A note says what the destination receives. */
export interface HandoffWording { label: string; note?: string }

export const HANDOFF_WORDING: Record<UniversalHandoffIntent, Partial<Record<UniversalHandoffDestination, HandoffWording>>> = {
  open: {
    'neural-map': { label: 'Open in Neural Map', note: 'with its links' },
    files: { label: 'Open in Unified Files', note: 'the complete record' },
    analytics: { label: 'Open in Analytics' },
    reader: { label: 'Open in Article Reader', note: 'the retained revision' },
    alco: { label: 'Open in Stock Desk' },
    'world-map': { label: 'Open in World Map', note: 'recorded places only' },
  },
  send: {
    'intel-search': { label: 'Send to Intel Search', note: 'unsent draft' },
    'report-studio': { label: 'Send to Report Studio', note: 'unsent cited brief' },
    'neural-map': { label: 'Send to Neural Map', note: 'as a selection' },
    'world-map': { label: 'Send to World Map', note: 'as a layer' },
    predictions: { label: 'Send to Predictions', note: 'as the subject or story' },
  },
  refine: {
    'intel-search': { label: 'Refine with Intel Search', note: 'critique' },
    'report-studio': { label: 'Refine with Report Studio', note: 'revision' },
    'neural-map': { label: 'Refine with Neural Map Build' },
  },
};

/** The destination a host feature is, so a feature never offers itself under Open in or Send to. */
export const HANDOFF_SELF: Record<string, UniversalHandoffDestination | undefined> = {
  files: 'files',
  'neural-map': 'neural-map',
  'world-map': 'world-map',
  'intel-search': 'intel-search',
  analytics: 'analytics',
  'report-studio': 'report-studio',
  reader: 'reader',
  'article-reader': 'reader',
  predictions: 'predictions',
  alco: 'alco',
};

/** Return-trail titles for the features that host the menu. */
export const HANDOFF_ORIGIN_TITLES: Record<string, string> = {
  files: 'Unified Files',
  'neural-map': 'Neural Map',
  'world-map': 'World Map',
  'intel-search': 'Intel Search',
  analytics: 'Analytics',
  'report-studio': 'Report Studio',
  reader: 'Article Reader',
  predictions: 'Predictions',
  alco: 'Stock Desk',
  investigations: 'Investigations',
  'global-feed': 'Global Feed',
};

export const handoffLabel = (intent: UniversalHandoffIntent, destination: UniversalHandoffDestination) =>
  HANDOFF_WORDING[intent][destination]?.label || destination;
