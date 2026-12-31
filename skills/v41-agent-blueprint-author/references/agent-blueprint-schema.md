# V4.1 Agent Blueprint schema

Required JSON shape:

```json
{
  "id": "domain-agent",
  "name": "Domain Agent",
  "description": "One-sentence operational role.",
  "version": 1,
  "icon": "brain-circuit",
  "roleClass": "analysis",
  "mission": {
    "goal": "Concrete owned outcome",
    "requirementsOwned": ["requirement-id"],
    "nonGoals": ["Explicit exclusions"],
    "expectedArtifact": "artifact/schema-id",
    "completionCriteria": ["Testable criterion"],
    "escalationCriteria": ["When to hand off or request approval"],
    "evidenceThreshold": "corroborated"
  },
  "staticInstructions": ["Stable behavioral rule"],
  "worldModelMethodRefs": ["method-id@version"],
  "legacyMethodRefs": [],
  "defaultQuantity": {"mode": "bounded_adaptive", "min": 1, "max": 4, "scaleBy": "requirements"},
  "defaultModelPolicy": {
    "profile": "balanced",
    "requiredCapabilities": ["reasoning", "structured_output", "tool_use"],
    "preferredCapabilities": ["streaming"],
    "reasoningDepth": "standard",
    "latencyPreference": "balanced",
    "fallbackProfiles": ["fast"]
  },
  "defaultTools": [],
  "defaultData": [],
  "executionPolicy": {
    "timeoutSec": 300,
    "retry": {"maxAttempts": 2, "backoff": "exponential", "initialDelayMs": 1000, "retryOn": ["provider_error", "timeout"]},
    "checkpoint": {"mode": "on_completion"},
    "cancellation": "safe_boundary",
    "maxConcurrency": 2,
    "maxCalls": 8,
    "stopConditions": ["Completion criteria met", "Budget exhausted"]
  },
  "handoff": {
    "schemaId": "swarm-handoff/v1",
    "requiredFields": ["summary", "evidence_refs", "uncertainty", "unresolved_gaps", "mission_status"],
    "maxNarrativeChars": 12000,
    "requireEvidenceReferences": true,
    "allowUnstructuredFallback": false
  },
  "governance": {
    "privacyClass": "internal",
    "safetyClass": "standard",
    "humanApproval": "on_external_action",
    "allowedWorkspaces": ["current"],
    "exportPolicy": "manifest_only",
    "auditRequired": true,
    "provenanceRequired": true,
    "publicationStatus": "draft",
    "evaluationStatus": "untested"
  }
}
```

Allowed `roleClass`: `orchestrator`, `discovery`, `verification`, `analysis`, `mapping`, `chronology`, `domain_specialist`, `builder`, `red_team`, `synthesis`.

Tool references require `id`, `label`, `kind` (`runtime|app|browser|osint`), `access`, `operations`, `permissionScopes`, and `requiresHumanApproval`; `timeoutSec` is optional. Data references require `id`, `label`, `sourceType`, `scope`, `access`, `retrievalPolicy`, and `sensitivity`.
