export type PublicTrafficCamera = {
  id: string;
  provider: string;
  providerLabel: string;
  jurisdiction: string;
  name: string;
  roadway?: string;
  direction?: string;
  location?: string;
  latitude: number;
  longitude: number;
  imageUrl?: string;
  rawImageUrl?: string;
  videoUrl?: string;
  pageUrl?: string;
  licenseUrl?: string;
  status?: string;
  sourceType: 'official-dot' | 'official-city' | 'official-arcgis' | 'third-party';
  requiresKey: boolean;
  lastUpdated?: string;
  /** Earlier pictures the provider still publishes, newest first. */
  history?: Array<{ url: string; minutesAgo: number }>;
};

export type PublicTrafficCameraResponse = {
  cameras: PublicTrafficCamera[];
  providers: Array<{
    id: string;
    label: string;
    status: 'ok' | 'missing-key' | 'error';
    count: number;
    stale?: boolean;
    error?: string;
  }>;
};

export async function fetchPublicTrafficCameras(params: {
  providers?: string[];
  limit?: number;
  signal?: AbortSignal;
} = {}): Promise<PublicTrafficCameraResponse> {
  const search = new URLSearchParams();
  if (params.providers?.length) search.set('providers', params.providers.join(','));
  if (params.limit) search.set('limit', String(params.limit));

  const response = await fetch(`/api/public-traffic-cameras${search.toString() ? `?${search}` : ''}`, { signal: params.signal });
  if (!response.ok) throw Object.assign(new Error(`Public traffic camera fetch failed: ${response.status}`), { status: response.status });
  if(!/application\/(?:[\w.-]+\+)?json/i.test(response.headers.get('content-type')||''))throw Error('Camera provider returned a non-JSON response.');
  let value:unknown;try{value=await response.json();}catch{params.signal?.throwIfAborted();throw Error('Camera provider returned malformed JSON.');}
  if(!value||typeof value!=='object'||!Array.isArray((value as PublicTrafficCameraResponse).cameras)||!Array.isArray((value as PublicTrafficCameraResponse).providers))throw Error('Camera provider response is missing camera/source records.');
  return value as PublicTrafficCameraResponse;
}
