import { create } from 'zustand';
import { followOtherWindows } from '../platform/sessions/crossWindowStores';
import { persist } from 'zustand/middleware';
import { createDebouncedQuotaSafeStorage } from './safeStorage';
import { createProjectedJSONStorage } from './projectedJSONStorage';
import { newsOrigin } from '../shared/newsOrigin';

export interface WireEvent {
  id: string;
  title: string;
  summary: string;
  source: string;
  sourceType: 'news' | 'twitter' | 'threads' | 'reddit' | 'email' | 'telegram' | 'discord' | 'financial' | 'local' | 'github' | 'other';
  url: string;
  timestamp: number;
  aiAssessment?: string;
  aiAssessmentData?: FlashWireAssessment;
  aiAssessmentStatus?: 'instant' | 'complete' | 'failed';
  metadata?: any;
}

export interface FlashWireAssessment {
  strategicImpact: string[];
  entityRadar: {
    name: string;
    type: 'person' | 'organization' | 'location' | 'concept';
    description: string;
  }[];
  chronology: {
    time: string;
    event: string;
  }[];
  threatMatrix: {
    riskLevel: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
    primaryVector: string;
    secondaryRisks: string[];
    mitigation: string;
  };
}

export type OpenSecretsFeedState = 'idle' | 'loading' | 'fresh' | 'cached' | 'stale' | 'unavailable' | 'config-missing';

export type OpenSecretsFeedStatus = {
  state: OpenSecretsFeedState;
  checkedAt: number | null;
  message?: string;
};

const MAX_FLASH_EVENTS = 160;
const MAX_PERSISTED_FLASH_EVENTS = 80;
const MAX_FLASH_TEXT_LENGTH = 4000;
const TRACKING_QUERY_KEYS = new Set(['fbclid', 'gclid', 'mc_cid', 'mc_eid', 'ref', 'source']);

const normalizeWireText = (value: unknown) => String(value || '')
  .normalize('NFKC')
  .toLowerCase()
  .replace(/[^\p{L}\p{N}]+/gu, ' ')
  .trim();

const normalizeWireUrl = (value: unknown) => {
  const raw = String(value || '').trim();
  if (!raw) return '';
  try {
    const url = new URL(raw);
    url.hash = '';
    [...url.searchParams.keys()].forEach((key) => {
      if (key.toLowerCase().startsWith('utm_') || TRACKING_QUERY_KEYS.has(key.toLowerCase())) {
        url.searchParams.delete(key);
      }
    });
    url.hostname = url.hostname.toLowerCase();
    url.pathname = url.pathname.replace(/\/+$/, '') || '/';
    return url.toString();
  } catch {
    return raw.toLowerCase();
  }
};

const wireEventIdentity = (event: WireEvent) => {
  // Gmail message URLs carry their unique id only in the hash fragment
  // (mail.google.com/...#inbox/<id>), which normalizeWireUrl strips. Keying those off
  // the stable message id keeps every email distinct instead of collapsing to one.
  const gmailId = event.metadata?.gmailMessageId;
  if (gmailId) return `gmail:${gmailId}`;
  const url = normalizeWireUrl(event.url || event.metadata?.article?.link || event.metadata?.article?.url);
  if (url) return `url:${url}`;
  return `text:${normalizeWireText(event.source)}:${normalizeWireText(event.title)}`;
};

export function dedupeWireEvents(events: WireEvent[], limit = MAX_FLASH_EVENTS) {
  const sorted = [...events].sort((left, right) => right.timestamp - left.timestamp);
  const seen = new Set<string>();
  const unique: WireEvent[] = [];
  for (const event of sorted) {
    const identity = wireEventIdentity(event);
    if (seen.has(identity)) continue;
    seen.add(identity);
    unique.push(event);
    if (unique.length >= limit) break;
  }
  return unique;
}

export function acceptedWireEvents(incoming: WireEvent[], existing: WireEvent[]) {
  const existingIdentities = new Set(existing.map(wireEventIdentity));
  const accepted: WireEvent[] = [];
  for (const event of incoming) {
    const identity = wireEventIdentity(event);
    if (existingIdentities.has(identity)) continue;
    existingIdentities.add(identity);
    accepted.push(event);
  }
  return accepted;
}

function trimText(value: unknown, maxLength = MAX_FLASH_TEXT_LENGTH) {
  if (typeof value !== 'string') return value;
  return value.length > maxLength ? `${value.slice(0, maxLength)}...[truncated]` : value;
}

function trimWireEvent(event: WireEvent): WireEvent {
  const metadata = event.metadata || {};
  const article = metadata.article || {};
  const lightArticle = article && typeof article === 'object'
    ? {
      id: article.id,
      title: trimText(article.title, 500),
      link: article.link,
      pubDate: article.pubDate,
      source: trimText(article.source, 200),
      excerpt: trimText(article.excerpt, 1200),
      summary: trimText(article.summary, 1200),
      contentSnippet: trimText(article.contentSnippet, 1600),
      siteName: trimText(article.siteName, 200),
      byline: trimText(article.byline, 200),
      image: article.image,
      url: article.url,
      category: trimText(article.category, 120),
      tags: Array.isArray(article.tags) ? article.tags.slice(0, 12).map((tag: unknown) => trimText(tag, 80)) : undefined,
      provider: trimText(article.provider, 120),
      language: trimText(article.language, 40),
      region: trimText(article.region, 80),
      biasRating: article.biasRating,
      factualityRating: article.factualityRating,
      owner: trimText(article.owner, 200),
      ownership: trimText(article.ownership, 200),
      sourceProfile: article.sourceProfile && typeof article.sourceProfile === 'object'
        ? {
          name: trimText(article.sourceProfile.name, 200),
          country: trimText(article.sourceProfile.country, 100),
          owner: trimText(article.sourceProfile.owner, 200),
          bias: article.sourceProfile.bias,
          factuality: article.sourceProfile.factuality,
        }
        : undefined,
      content: trimText(article.content, MAX_FLASH_TEXT_LENGTH),
      textContent: trimText(article.textContent, MAX_FLASH_TEXT_LENGTH),
    }
    : undefined;

  return {
    ...event,
    title: trimText(event.title, 500) as string,
    summary: trimText(event.summary, 1600) as string,
    aiAssessment: trimText(event.aiAssessment, 1600) as string | undefined,
    aiAssessmentData: event.aiAssessmentData ? {
      strategicImpact: event.aiAssessmentData.strategicImpact.slice(0, 5).map((item) => trimText(item, 420) as string),
      entityRadar: event.aiAssessmentData.entityRadar.slice(0, 6).map((entity) => ({
        name: trimText(entity.name, 160) as string,
        type: entity.type,
        description: trimText(entity.description, 320) as string,
      })),
      chronology: event.aiAssessmentData.chronology.slice(0, 5).map((item) => ({
        time: trimText(item.time, 120) as string,
        event: trimText(item.event, 360) as string,
      })),
      threatMatrix: {
        riskLevel: event.aiAssessmentData.threatMatrix.riskLevel,
        primaryVector: trimText(event.aiAssessmentData.threatMatrix.primaryVector, 360) as string,
        secondaryRisks: event.aiAssessmentData.threatMatrix.secondaryRisks.slice(0, 5).map((item) => trimText(item, 280) as string),
        mitigation: trimText(event.aiAssessmentData.threatMatrix.mitigation, 420) as string,
      },
    } : undefined,
    aiAssessmentStatus: event.aiAssessmentStatus,
      metadata: {
        ...newsOrigin(event, metadata, article),
        source: metadata.source,
        category: metadata.category,
        provider: metadata.provider,
        biasRating: metadata.biasRating,
        factualityRating: metadata.factualityRating,
        owner: metadata.owner,
        coverageClusterId: metadata.coverageClusterId,
        skipAutoAssessment: metadata.skipAutoAssessment,
        preParsed: metadata.preParsed,
        gmailMessageId: metadata.gmailMessageId,
        gmailThreadId: metadata.gmailThreadId,
        x: metadata.x && typeof metadata.x === 'object'
          ? {
            mode: metadata.x.mode,
            tweetId: metadata.x.tweetId,
            authorId: metadata.x.authorId,
            accountId: metadata.x.accountId,
            accountUsername: metadata.x.accountUsername,
            username: metadata.x.username,
            name: metadata.x.name,
            profileImageUrl: metadata.x.profileImageUrl,
            verified: metadata.x.verified,
            publicMetrics: metadata.x.publicMetrics,
            authorMetrics: metadata.x.authorMetrics,
            conversationId: metadata.x.conversationId,
            lang: metadata.x.lang,
            urls: Array.isArray(metadata.x.urls) ? metadata.x.urls.slice(0, 8) : undefined,
            references: Array.isArray(metadata.x.references) ? metadata.x.references.slice(0, 4) : undefined,
          }
          : undefined,
        article: lightArticle,
      },
    };
}

interface FlashWireState {
  events: WireEvent[];
  lastFetched: number | null;
  isFetching: boolean;
  openSecretsStatus: OpenSecretsFeedStatus;
  connectedSources: {
    news: boolean;
    twitter: boolean;
    threads: boolean;
    reddit: boolean;
    email: boolean;
    telegram: boolean;
    discord: boolean;
    financial: boolean;
    opensecrets: boolean;
    local: boolean;
    github: boolean;
  };
  gmailToken: string | null;
  gmailTokenExpiresAt: number | null;
  gmailRefreshAvailable: boolean;
  gmailAccountEmail: string | null;
  xToken: string | null;
  xTokenExpiresAt: number | null;
  xRefreshAvailable: boolean;
  xUsername: string | null;
  setGmailToken: (token: string | null) => void;
  setGmailAuth: (auth: { token: string | null; expiresAt?: number | null; refreshAvailable?: boolean; accountEmail?: string | null }) => void;
  setXAuth: (auth: { token: string | null; expiresAt?: number | null; refreshAvailable?: boolean; username?: string | null }) => void;
  setEvents: (events: WireEvent[]) => void;
  addEvents: (events: WireEvent[]) => WireEvent[];
  setFetching: (isFetching: boolean) => void;
  setOpenSecretsStatus: (status: OpenSecretsFeedStatus) => void;
  toggleSource: (source: keyof FlashWireState['connectedSources']) => void;
  updateAssessment: (
    id: string,
    assessment: string,
    data?: FlashWireAssessment,
    status?: WireEvent['aiAssessmentStatus'],
  ) => void;
  clearFlashWireStorage: () => void;
}

type PersistedFlashWireState = Pick<FlashWireState,
  | 'events'
  | 'connectedSources'
  | 'lastFetched'
  | 'gmailRefreshAvailable'
  | 'gmailAccountEmail'
  | 'xRefreshAvailable'
  | 'xUsername'
>;

let previousFlashWireProjection: {
  events: WireEvent[];
  connectedSources: FlashWireState['connectedSources'];
  lastFetched: number | null;
  gmailRefreshAvailable: boolean;
  gmailAccountEmail: string | null;
  xRefreshAvailable: boolean;
  xUsername: string | null;
  value: PersistedFlashWireState;
} | undefined;

function projectFlashWireState(state: FlashWireState): PersistedFlashWireState {
  if (previousFlashWireProjection
    && previousFlashWireProjection.events === state.events
    && previousFlashWireProjection.connectedSources === state.connectedSources
    && previousFlashWireProjection.lastFetched === state.lastFetched
    && previousFlashWireProjection.gmailRefreshAvailable === state.gmailRefreshAvailable
    && previousFlashWireProjection.gmailAccountEmail === state.gmailAccountEmail
    && previousFlashWireProjection.xRefreshAvailable === state.xRefreshAvailable
    && previousFlashWireProjection.xUsername === state.xUsername) {
    return previousFlashWireProjection.value;
  }
  const value: PersistedFlashWireState = {
    events: state.events.slice(0, MAX_PERSISTED_FLASH_EVENTS).map(trimWireEvent),
    connectedSources: state.connectedSources,
    lastFetched: state.lastFetched,
    gmailRefreshAvailable: state.gmailRefreshAvailable,
    gmailAccountEmail: state.gmailAccountEmail,
    xRefreshAvailable: state.xRefreshAvailable,
    xUsername: state.xUsername,
  };
  previousFlashWireProjection = {
    events: state.events,
    connectedSources: state.connectedSources,
    lastFetched: state.lastFetched,
    gmailRefreshAvailable: state.gmailRefreshAvailable,
    gmailAccountEmail: state.gmailAccountEmail,
    xRefreshAvailable: state.xRefreshAvailable,
    xUsername: state.xUsername,
    value,
  };
  return value;
}

function compactFlashWirePersisted(value: unknown) {
  if (!value || typeof value !== 'object') return value;
  const persisted = value as { state?: Partial<FlashWireState> };
  if (!persisted.state) return value;
  const connectedSources = persisted.state.connectedSources
    ? {
      ...persisted.state.connectedSources,
      // Connector reads have moved to the explicit External Apps authority.
      // A persisted old source toggle must never reactivate private polling.
      email: false,
      twitter: false,
      threads: false,
      reddit: false,
      telegram: false,
      discord: false,
      financial: false,
      local: false,
      github: false,
      opensecrets: persisted.state.connectedSources.opensecrets ?? true,
    }
    : persisted.state.connectedSources;

  return {
    ...persisted,
    state: {
      ...persisted.state,
      events: (persisted.state.events || [])
        .filter((event) => event.sourceType !== 'email' && event.sourceType !== 'twitter'
          && !String(event.metadata?.source || '').startsWith('alco-'))
        .slice(0, MAX_PERSISTED_FLASH_EVENTS)
        .map((event) => trimWireEvent(event)),
      connectedSources,
      gmailToken: null,
      gmailTokenExpiresAt: null,
      gmailRefreshAvailable: false,
      gmailAccountEmail: null,
      xToken: null,
      xTokenExpiresAt: null,
      xRefreshAvailable: false,
      xUsername: null,
      isFetching: false,
    },
  };
}

export const useFlashWireStore = create<FlashWireState>()(
  persist(
    (set) => ({
      events: [],
      lastFetched: null,
      isFetching: false,
      openSecretsStatus: { state: 'idle', checkedAt: null },
      connectedSources: {
        news: true,
        twitter: false,
        threads: false,
        reddit: false,
        email: false,
        telegram: false,
        discord: false,
        financial: false,
        opensecrets: true,
        local: false,
        github: false,
      },
      gmailToken: null,
      gmailTokenExpiresAt: null,
      gmailRefreshAvailable: false,
      gmailAccountEmail: null,
      xToken: null,
      xTokenExpiresAt: null,
      xRefreshAvailable: false,
      xUsername: null,
      setGmailToken: (token) => set((state) => token
        ? { gmailToken: token }
        : { gmailToken: null, gmailTokenExpiresAt: null, gmailRefreshAvailable: false, gmailAccountEmail: null,
            events: state.events.filter((event) => event.sourceType !== 'email') }
      ),
      setGmailAuth: (auth) => set((state) => ({
        gmailToken: auth.token,
        gmailTokenExpiresAt: auth.expiresAt ?? null,
        gmailRefreshAvailable: Boolean(auth.refreshAvailable),
        gmailAccountEmail: auth.accountEmail ?? null,
        events: !auth.token || (state.gmailAccountEmail && state.gmailAccountEmail !== (auth.accountEmail ?? null))
          ? state.events.filter((event) => event.sourceType !== 'email') : state.events,
      })),
      setXAuth: (auth) => set({
        xToken: auth.token,
        xTokenExpiresAt: auth.expiresAt ?? null,
        xRefreshAvailable: Boolean(auth.refreshAvailable),
        xUsername: auth.username ?? null,
      }),
      setEvents: (events) => {
        const nextEvents = dedupeWireEvents(events);
        set({ events: nextEvents, lastFetched: Date.now() });
      },
      addEvents: (newEvents) => {
        let accepted: WireEvent[] = [];
        set((state) => {
          accepted = acceptedWireEvents(newEvents, state.events);
          return { events: dedupeWireEvents([...accepted, ...state.events]), lastFetched: Date.now() };
        });
        return accepted;
      },
      setFetching: (isFetching) => set({ isFetching }),
      setOpenSecretsStatus: (openSecretsStatus) => set({ openSecretsStatus }),
      toggleSource: (source) => set((state) => ({
        connectedSources: { ...state.connectedSources, [source]: !state.connectedSources[source] }
      })),
      updateAssessment: (id, assessment, data, status = 'complete') => set((state) => ({
        events: state.events.map(e => e.id === id ? {
          ...e,
          aiAssessment: assessment,
          aiAssessmentData: data,
          aiAssessmentStatus: status,
        } : e)
      })),
      clearFlashWireStorage: () => set({ events: [], lastFetched: 0 })
    }),
    {
      name: 'flash-wire-storage',
      storage: createProjectedJSONStorage(() => createDebouncedQuotaSafeStorage(compactFlashWirePersisted, 500)),
      partialize: (state) => projectFlashWireState(state),
    }
  )
);

// Two sessions at once: read another window's save before the next one (platform/sessions/crossWindowStores.ts).
followOtherWindows(useFlashWireStore);
