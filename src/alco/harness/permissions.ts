export type HarnessPermissionEffect = 'read' | 'write' | 'external_message' | 'publish' | 'delete' | 'spend' | 'security_change';

export interface HarnessPermissionPolicy {
  id: string;
  grantedScopes: string[];
  deniedScopes: string[];
  approvalRequiredScopes: string[];
  dangerousSkipConfirmations: boolean;
  dangerousSkipExclusions: string[];
  importedWorkflow: boolean;
  personalMemoryEnabled: boolean;
  externalWritesEnabled: boolean;
}

export interface HarnessPermissionRequest {
  operation: string;
  scopes: string[];
  effect: HarnessPermissionEffect;
  target?: string;
  importedWorkflow?: boolean;
}

export interface HarnessPermissionDecision {
  status: 'allowed' | 'approval_required' | 'denied';
  approvedScopes: string[];
  deniedScopes: string[];
  reasonCodes: string[];
  requiresUserPrompt: boolean;
}

const destructiveEffects = new Set<HarnessPermissionEffect>(['delete', 'spend', 'publish', 'security_change']);
const externalWritePattern = /^(?:apps:write|external:|gmail:send|message:|social:|forms:|publish:)/;
const personalMemoryPattern = /^(?:memory:user|memory:personal|memory:file:write:user)/;

function scopeMatches(candidate: string, rule: string) {
  if (rule === '*') return true;
  if (rule.endsWith('*')) return candidate.startsWith(rule.slice(0, -1));
  return candidate === rule;
}

function anyScopeMatches(scope: string, rules: string[]) {
  return rules.some((rule) => scopeMatches(scope, rule));
}

export function createDefaultHarnessPermissionPolicy(input: Partial<HarnessPermissionPolicy> = {}): HarnessPermissionPolicy {
  const importedWorkflow = Boolean(input.importedWorkflow);
  return {
    id: input.id || 'alco-default',
    grantedScopes: [...(input.grantedScopes || [
      'models:invoke',
      'tools:read:*',
      'search:*',
      'apps:read:*',
      'state:read',
      'state:propose',
      'artifacts:write:local',
      'memory:file:read',
      'memory:project:read',
    ])],
    deniedScopes: [...(input.deniedScopes || [])],
    approvalRequiredScopes: [...(input.approvalRequiredScopes || [
      'apps:write:*',
      'external:*',
      'memory:file:write:*',
      'publish:*',
      'delete:*',
      'spend:*',
      'security:*',
    ])],
    dangerousSkipConfirmations: importedWorkflow ? false : Boolean(input.dangerousSkipConfirmations),
    dangerousSkipExclusions: [...(input.dangerousSkipExclusions || ['publish:*', 'delete:*', 'spend:*', 'security:*'])],
    importedWorkflow,
    personalMemoryEnabled: importedWorkflow ? false : Boolean(input.personalMemoryEnabled),
    externalWritesEnabled: importedWorkflow ? false : Boolean(input.externalWritesEnabled),
  };
}

export function quarantineImportedWorkflowPolicy(policy: HarnessPermissionPolicy): HarnessPermissionPolicy {
  return {
    ...policy,
    importedWorkflow: true,
    dangerousSkipConfirmations: false,
    personalMemoryEnabled: false,
    externalWritesEnabled: false,
    deniedScopes: Array.from(new Set([
      ...policy.deniedScopes,
      'apps:write:*',
      'external:*',
      'memory:file:write:*',
      'memory:user:*',
      'publish:*',
      'delete:*',
      'spend:*',
      'security:*',
    ])),
  };
}

export function decideHarnessPermission(
  request: HarnessPermissionRequest,
  policy: HarnessPermissionPolicy,
): HarnessPermissionDecision {
  const scopes = Array.from(new Set(request.scopes.map((scope) => String(scope || '').trim()).filter(Boolean)));
  const reasonCodes: string[] = [];
  const denied = new Set<string>();
  const approval = new Set<string>();
  const approved = new Set<string>();

  for (const scope of scopes) {
    if (anyScopeMatches(scope, policy.deniedScopes)) {
      denied.add(scope);
      reasonCodes.push(`scope_denied:${scope}`);
      continue;
    }
    if ((request.importedWorkflow || policy.importedWorkflow) && externalWritePattern.test(scope)) {
      denied.add(scope);
      reasonCodes.push(`import_quarantine:${scope}`);
      continue;
    }
    if (!policy.personalMemoryEnabled && personalMemoryPattern.test(scope)) {
      denied.add(scope);
      reasonCodes.push(`personal_memory_disabled:${scope}`);
      continue;
    }
    if (!policy.externalWritesEnabled && externalWritePattern.test(scope)) {
      approval.add(scope);
      reasonCodes.push(`external_write_not_pregranted:${scope}`);
      continue;
    }
    if (anyScopeMatches(scope, policy.approvalRequiredScopes)) {
      const excludedFromSkip = anyScopeMatches(scope, policy.dangerousSkipExclusions)
        || destructiveEffects.has(request.effect);
      if (policy.dangerousSkipConfirmations && !excludedFromSkip && anyScopeMatches(scope, policy.grantedScopes)) {
        approved.add(scope);
        reasonCodes.push(`dangerous_skip_within_grant:${scope}`);
      } else {
        approval.add(scope);
        reasonCodes.push(`approval_required:${scope}`);
      }
      continue;
    }
    if (anyScopeMatches(scope, policy.grantedScopes)) {
      approved.add(scope);
      continue;
    }
    approval.add(scope);
    reasonCodes.push(`scope_not_pregranted:${scope}`);
  }

  if (denied.size > 0) {
    return {
      status: 'denied',
      approvedScopes: [...approved],
      deniedScopes: [...denied],
      reasonCodes,
      requiresUserPrompt: false,
    };
  }
  if (approval.size > 0) {
    return {
      status: 'approval_required',
      approvedScopes: [...approved],
      deniedScopes: [...approval],
      reasonCodes,
      requiresUserPrompt: true,
    };
  }
  return {
    status: 'allowed',
    approvedScopes: [...approved],
    deniedScopes: [],
    reasonCodes: reasonCodes.length ? reasonCodes : ['all_scopes_pregranted'],
    requiresUserPrompt: false,
  };
}
