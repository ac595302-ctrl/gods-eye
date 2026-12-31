import { ConnectorError } from './types';
import type { CapabilityDefinition, ConnectorId, GrantConstraints, Principal, ProviderConnectionSnapshot } from './types';
import { ConnectorStore } from './connectorStore';

export type ProviderConnectionResolver = (connectorId: ConnectorId) => ProviderConnectionSnapshot | null;

export interface PermissionDecision {
  constraints: GrantConstraints;
}

export class ConnectorPermissions {
  constructor(private readonly store: ConnectorStore) {}

  check(principal: Principal, capability: CapabilityDefinition, connection: ProviderConnectionSnapshot | null): PermissionDecision {
    if (!connection || typeof connection.accountId !== 'string' || !connection.accountId.trim()
      || typeof connection.generation !== 'string' || !connection.generation.trim()
      || !Array.isArray(connection.scopes)) {
      throw new ConnectorError('not_connected', 'The provider account is not connected.');
    }
    const scopes = new Set(connection.scopes);
    const missingScopes = capability.requiredScopes.filter((scope) => !scopes.has(scope));
    if (capability.requiredScopeAnyOf?.length && !capability.requiredScopeAnyOf.some((scope) => scopes.has(scope))) {
      missingScopes.push(...capability.requiredScopeAnyOf);
    }
    if (missingScopes.length) {
      throw new ConnectorError('scope_missing', 'The connected provider is missing required scopes.', { missingScopes });
    }

    if (!this.store.isCapabilityEnabled(capability.connectorId, capability.id)) {
      throw new ConnectorError('capability_disabled', 'This connector capability is disabled.');
    }

    if (principal.kind === 'operator') return { constraints: {} };

    if (!principal.grantScope.trim()) throw new ConnectorError('not_granted', 'The agent has no grant for this capability.');
    const constraints = this.store.getGrant(principal.grantScope, capability.connectorId, capability.id);
    if (!constraints) throw new ConnectorError('not_granted', 'The agent has no grant for this capability.');
    return { constraints };
  }
}
