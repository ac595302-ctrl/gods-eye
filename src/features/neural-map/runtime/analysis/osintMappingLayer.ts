import type { WorldMemoryIngestRequest } from '../../../../types/worldMemory';

export type OsintMapNodeType =
  | 'person'
  | 'organization'
  | 'location'
  | 'event'
  | 'identifier'
  | 'source'
  | 'note'
  | 'asset';

export interface OsintLocationPin {
  id: string;
  label: string;
  lat: number;
  lng: number;
  address?: string;
  category?: string;
  notes?: string;
  color?: string;
  confidence?: number;
  linkedTo?: string[];
  layerId?: string;
}

export interface OsintMapIdentifier {
  id: string;
  label: string;
  type: OsintMapNodeType;
  summary?: string;
  tags?: string[];
  confidence?: number;
  data?: Record<string, unknown>;
}

export interface OsintMapLink {
  id: string;
  source: string;
  target: string;
  label: string;
  type?: string;
  evidence?: string;
  confidence?: number;
  color?: string;
}

export interface OsintMapLayer {
  id: string;
  label: string;
  description?: string;
  visible?: boolean;
  color?: string;
}

export interface OsintMappingProject {
  id: string;
  title: string;
  description?: string;
  pins: OsintLocationPin[];
  identifiers: OsintMapIdentifier[];
  links: OsintMapLink[];
  layers: OsintMapLayer[];
  createdAt: string;
}

function clean(value: unknown, fallback = '') {
  return String(value ?? fallback).replace(/\s+/g, ' ').trim();
}

function idSafe(value: unknown, prefix: string) {
  const cleaned = clean(value).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return cleaned ? `${prefix}-${cleaned.slice(0, 96)}` : `${prefix}-${Date.now().toString(36)}`;
}

function numberValue(value: unknown) {
  const numeric = typeof value === 'number' ? value : typeof value === 'string' ? Number(value.trim()) : NaN;
  return Number.isFinite(numeric) ? numeric : undefined;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function asArray(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.filter((item) => item && typeof item === 'object') as Record<string, unknown>[] : [];
}

export class OsintMappingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'OsintMappingError';
  }
}

export function normalizeOsintMappingProject(input: unknown): OsintMappingProject {
  if (!input || (typeof input !== 'object' && typeof input !== 'string')) {
    throw new OsintMappingError('OSINT mapping import must be a JSON object or project payload.');
  }
  const raw = asRecord(input);
  const rawPins = [
    ...asArray(raw.pins),
    ...asArray(raw.locations),
    ...asArray(raw.markers),
    ...asArray(raw.places),
  ];
  const pins = rawPins.map((pin, index): OsintLocationPin | null => {
    const data = asRecord(pin.data);
    const lat = numberValue(pin.lat ?? pin.latitude ?? data.lat ?? data.latitude);
    const lng = numberValue(pin.lng ?? pin.lon ?? pin.longitude ?? data.lng ?? data.lon ?? data.longitude);
    if (lat == null || lng == null) return null;
    const label = clean(pin.label ?? pin.name ?? pin.title ?? pin.address, `Location ${index + 1}`);
    return {
      id: clean(pin.id, idSafe(label, 'pin')),
      label,
      lat,
      lng,
      address: clean(pin.address ?? data.address) || undefined,
      category: clean(pin.category ?? pin.type ?? data.category) || undefined,
      notes: clean(pin.notes ?? pin.summary ?? pin.description ?? data.notes) || undefined,
      color: clean(pin.color) || undefined,
      confidence: numberValue(pin.confidence),
      linkedTo: Array.isArray(pin.linkedTo) ? pin.linkedTo.map(String) : [],
      layerId: clean(pin.layerId ?? pin.layer) || undefined,
    };
  }).filter(Boolean) as OsintLocationPin[];

  const rawIdentifiers = [
    ...asArray(raw.identifiers),
    ...asArray(raw.entities),
    ...asArray(raw.nodes),
    ...asArray(raw.people),
    ...asArray(raw.assets),
  ];
  const identifiers = rawIdentifiers.map((entity, index): OsintMapIdentifier => {
    const label = clean(entity.label ?? entity.name ?? entity.title, `Identifier ${index + 1}`);
    return {
      id: clean(entity.id, idSafe(label, 'id')),
      label,
      type: clean(entity.type ?? entity.kind, 'identifier') as OsintMapNodeType,
      summary: clean(entity.summary ?? entity.description ?? entity.notes) || undefined,
      tags: Array.isArray(entity.tags) ? entity.tags.map(String).slice(0, 24) : [],
      confidence: numberValue(entity.confidence),
      data: asRecord(entity.data),
    };
  });

  const rawLinks = [
    ...asArray(raw.links),
    ...asArray(raw.connections),
    ...asArray(raw.edges),
    ...asArray(raw.relationships),
  ];
  const links = rawLinks.map((link, index): OsintMapLink | null => {
    const source = clean(link.source ?? link.from ?? link.sourceId ?? link.sourceObjectId);
    const target = clean(link.target ?? link.to ?? link.targetId ?? link.targetObjectId);
    if (!source || !target) return null;
    return {
      id: clean(link.id, `osint-link-${index + 1}`),
      source,
      target,
      label: clean(link.label ?? link.type ?? link.relation, 'linked to'),
      type: clean(link.type ?? link.relation) || undefined,
      evidence: clean(link.evidence ?? link.reason ?? link.notes) || undefined,
      confidence: numberValue(link.confidence),
      color: clean(link.color) || undefined,
    };
  }).filter(Boolean) as OsintMapLink[];

  const layers = asArray(raw.layers).map((layer, index): OsintMapLayer => ({
    id: clean(layer.id, `layer-${index + 1}`),
    label: clean(layer.label ?? layer.name ?? layer.title, `Layer ${index + 1}`),
    description: clean(layer.description ?? layer.summary) || undefined,
    visible: layer.visible !== false,
    color: clean(layer.color) || undefined,
  }));

  const title = clean(raw.title ?? raw.name, 'OSINT Mapping Project');
  const project = {
    id: clean(raw.id, idSafe(title, 'osint-map')),
    title,
    description: clean(raw.description ?? raw.summary) || undefined,
    pins,
    identifiers,
    links,
    layers,
    createdAt: clean(raw.createdAt ?? raw.created_at, new Date().toISOString()),
  };
  if (project.pins.length === 0 && project.identifiers.length === 0 && project.links.length === 0) {
    throw new OsintMappingError('OSINT mapping import did not contain any pins, identifiers, or links.');
  }
  return project;
}

export function osintMappingProjectToWorldMemoryPackets(project: OsintMappingProject): WorldMemoryIngestRequest[] {
  const datasetId = `osint-map-${project.id.replace(/[^a-zA-Z0-9_-]+/g, '-').slice(0, 80)}`;
  const locationObjects = project.pins.map((pin) => ({
    id: pin.id,
    label: pin.label,
    type: 'location',
    summary: pin.notes || pin.address || pin.category,
    confidence: pin.confidence,
    tags: [pin.category, pin.layerId].filter(Boolean),
    data: {
      lat: pin.lat,
      lng: pin.lng,
      address: pin.address,
      color: pin.color,
      layerId: pin.layerId,
    },
  }));
  const identifierObjects = project.identifiers.map((identifier) => ({
    id: identifier.id,
    label: identifier.label,
    type: identifier.type,
    summary: identifier.summary,
    tags: identifier.tags,
    confidence: identifier.confidence,
    data: identifier.data,
  }));
  const pinLinks = project.pins.flatMap((pin) =>
    (pin.linkedTo || []).map((target) => ({
      source: pin.label,
      target,
      label: 'pin linked to',
      type: 'linked_to',
      confidence: pin.confidence,
      evidence: pin.notes || pin.address,
    }))
  );

  return [{
    id: `wm_${datasetId}`,
    title: `OSINT Map · ${project.title}`,
    sourceApp: 'osint-mapping-layer',
    sourceKind: 'dataset_import',
    scopeKey: 'osint-map',
    datasetId,
    sensitivity: 'internal',
    text: JSON.stringify(project, null, 2),
    tags: ['osint-map', 'location-layer', 'mapping', ...project.layers.map((layer) => layer.label)].slice(0, 64),
    labels: [project.title, ...project.pins.map((pin) => pin.label), ...project.identifiers.map((identifier) => identifier.label)].slice(0, 64),
    entities: [...project.pins.map((pin) => pin.label), ...project.identifiers.map((identifier) => identifier.label)].slice(0, 180),
    metadata: {
      title: project.title,
      description: project.description,
      projectId: project.id,
      layers: project.layers,
      locations: project.pins,
      objects: [...locationObjects, ...identifierObjects],
      links: [...project.links, ...pinLinks],
    },
  }];
}

export const OSINT_MAPPING_AGENT_INSTRUCTION = [
  'God’s Eye OSINT Mapping Layer is a native app data format, not an external web dependency.',
  'Use it when an investigation needs locations, pins, routes, co-location, travel/activity anchors, or map-linked entity evidence.',
  'Every pin, identifier, and relationship is ingested into Unified Memory, then projected into Neural Map and World Map.',
  'Agents may request an OSINT map packet as context when location evidence can clarify identity, chronology, proximity, or event linkage.',
].join('\n');
