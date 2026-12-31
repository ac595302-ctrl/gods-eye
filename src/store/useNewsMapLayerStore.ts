import { create } from 'zustand';
import { followOtherWindows } from '../platform/sessions/crossWindowStores';
import { persist } from 'zustand/middleware';
import type { Article } from './useNewsStore';
import type { NewsMapCategory, NewsRegion } from '../features/world-map/runtime/geographic-data/newsGeoExtraction';
import { createDebouncedQuotaSafeStorage, createQuotaSafeStorage } from './safeStorage';
import { createProjectedJSONStorage } from './projectedJSONStorage';

export interface NewsMapLayer {
  id: string;
  name: string;
  query: string;
  locationName: string;
  lat: number | null;
  lng: number | null;
  /** Only a deliberate pin may locate this exact report by hand. */
  manualArticleId?: string;
  region: NewsRegion;
  color: string;
  category?: NewsMapCategory;
  symbol?: string;
  enabled: boolean;
  articles: Article[];
  createdAt: number;
  updatedAt: number;
}

interface NewsMapLayerState {
  layers: NewsMapLayer[];
  upsertLayer: (layer: NewsMapLayer) => void;
  removeLayer: (id: string) => void;
  toggleLayer: (id: string) => void;
  updateLayer: (id: string, patch: Partial<Omit<NewsMapLayer, 'id' | 'createdAt'>>) => void;
}

const MAX_NEWS_MAP_LAYERS = 72;
const MAX_LAYER_RUNTIME_ARTICLES = 220;
const MAX_LAYER_PERSISTED_ARTICLES = 120;
const MAX_LAYER_TEXT = 1600;

function trimText(value: unknown, maxLength = MAX_LAYER_TEXT) {
  if (typeof value !== 'string') return value;
  return value.length > maxLength ? `${value.slice(0, maxLength)}...[truncated]` : value;
}

function trimArticle(article: Article): Article {
  const { embedding, ...lightArticle } = article;
  return {
    ...lightArticle,
    title: trimText(lightArticle.title, 500) as string,
    contentSnippet: trimText(lightArticle.contentSnippet, MAX_LAYER_TEXT) as string | undefined,
    provider: trimText(lightArticle.provider, 160) as string | undefined,
    source: trimText(lightArticle.source, 160) as string | undefined,
  };
}

const projectedNewsMapLayers = new WeakMap<NewsMapLayer, NewsMapLayer>();
let previousNewsMapLayerList: NewsMapLayer[] | undefined;
let previousNewsMapLayerProjection: NewsMapLayer[] | undefined;

function projectNewsMapLayer(layer: NewsMapLayer): NewsMapLayer {
  const cached = projectedNewsMapLayers.get(layer);
  if (cached) return cached;
  const projected = {
    ...layer,
    articles: layer.articles.slice(0, MAX_LAYER_PERSISTED_ARTICLES).map(trimArticle),
  };
  projectedNewsMapLayers.set(layer, projected);
  return projected;
}

function projectNewsMapLayers(state: NewsMapLayerState) {
  if (previousNewsMapLayerList !== state.layers) {
    previousNewsMapLayerList = state.layers;
    previousNewsMapLayerProjection = state.layers.slice(0, MAX_NEWS_MAP_LAYERS).map(projectNewsMapLayer);
  }
  return { layers: previousNewsMapLayerProjection || [] };
}

function compactNewsMapLayersPersisted(value: unknown) {
  if (!value || typeof value !== 'object') return value;
  const persisted = value as { state?: { layers?: NewsMapLayer[] } };
  if (!persisted.state) return value;

  return {
    ...persisted,
    state: {
      ...persisted.state,
      layers: (persisted.state.layers || []).slice(0, MAX_NEWS_MAP_LAYERS).map(projectNewsMapLayer),
    },
  };
}

function createNewsMapLayerStorage() {
  return typeof window === 'undefined'
    ? createQuotaSafeStorage(compactNewsMapLayersPersisted)
    : createDebouncedQuotaSafeStorage(compactNewsMapLayersPersisted, 500);
}

export const useNewsMapLayerStore = create<NewsMapLayerState>()(
  persist(
    (set) => ({
      layers: [],
      upsertLayer: (layer) => set((state) => {
        const safeLayer = {
          ...layer,
          articles: layer.articles.slice(0, MAX_LAYER_RUNTIME_ARTICLES).map(trimArticle),
          updatedAt: Date.now(),
        };
        const exists = state.layers.some((item) => item.id === layer.id);
        return {
          layers: exists
            ? state.layers.map((item) => item.id === layer.id ? { ...item, ...safeLayer, createdAt: item.createdAt } : item)
            : [safeLayer, ...state.layers].slice(0, MAX_NEWS_MAP_LAYERS),
        };
      }),
      removeLayer: (id) => set((state) => ({
        layers: state.layers.filter((layer) => layer.id !== id),
      })),
      toggleLayer: (id) => set((state) => ({
        layers: state.layers.map((layer) => layer.id === id ? { ...layer, enabled: !layer.enabled, updatedAt: Date.now() } : layer),
      })),
      updateLayer: (id, patch) => set((state) => ({
        layers: state.layers.map((layer) => layer.id === id ? { ...layer, ...patch, updatedAt: Date.now() } : layer),
      })),
    }),
    {
      name: 'news-map-layers-storage',
      storage: createProjectedJSONStorage(() => createNewsMapLayerStorage()),
      partialize: (state) => projectNewsMapLayers(state),
    }
  )
);

// Two sessions at once: read another window's save before the next one (platform/sessions/crossWindowStores.ts).
followOtherWindows(useNewsMapLayerStore);
