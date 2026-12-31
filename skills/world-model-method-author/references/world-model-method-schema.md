# World Model Method schema

```json
{
  "schemaVersion": "1.0",
  "id": "method-id",
  "name": "Reviewable method name",
  "version": 1,
  "status": "draft",
  "description": "Purpose and bounded scope",
  "applicability": {"include": [], "exclude": [], "freshnessDays": 90},
  "sources": [{
    "id": "source-1",
    "title": "Source title",
    "uri": "https://example.com/source",
    "publisher": "Publisher",
    "retrievedAt": "2026-01-01T00:00:00.000Z",
    "contentHash": "sha256:...",
    "licenseNote": "Review required",
    "sensitivity": "public"
  }],
  "concepts": [{"id": "concept-1", "label": "Concept", "definition": "Bounded definition", "sourceRefs": ["source-1"]}],
  "claims": [{"id": "claim-1", "statement": "Atomic claim", "confidence": 0.75, "sourceRefs": ["source-1"], "counterclaimRefs": []}],
  "procedures": [{"id": "procedure-1", "goal": "Goal", "steps": [], "preconditions": [], "stopConditions": [], "sourceRefs": ["source-1"]}],
  "counterexamples": [],
  "uncertainties": [],
  "evaluationCases": [{"id": "case-1", "input": "Test input", "expectedSignals": [], "unacceptableBehavior": [], "requiredEvidence": []}],
  "governance": {"privacyClass": "public", "provenanceRequired": true, "humanReviewed": false},
  "legacy": {"expertRagRefs": [], "promptBodiesImported": false}
}
```

Validation rules: IDs are stable and unique; each claim/procedure has at least one valid `sourceRef`; confidence is 0–1 and evidence-derived; private-person enrichment is prohibited; `promptBodiesImported` must remain `false`; time-sensitive methods require `freshnessDays`; conflicting claims remain separate and cross-linked.
