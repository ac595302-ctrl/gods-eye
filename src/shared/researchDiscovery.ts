import type { ResearchEngineStatus } from './externalResearch';

/** Metadata is not installation, authentication, a grant, or permission authority. */
export type ResearchDiscoveryStatus = ResearchEngineStatus & {
  catalogIdentity?: string;
  health?: 'healthy' | 'unavailable' | 'stale';
  displayOnly?: boolean;
  validatedAt?: number;
  requestId?: string;
  errorCode?: string;
};

export function isResearchEngineValidated(status: ResearchDiscoveryStatus | null | undefined): boolean {
  return Boolean(status && !status.displayOnly && !status.error && (!status.health || status.health === 'healthy')
    && status.installed && status.authenticated && !status.disabled);
}
