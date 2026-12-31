export const MAX_ACTIVE_APP_DATA_ITEMS_PER_NAMESPACE = 40;
export const MAX_APP_DATA_ITEM_UTF8_BYTES = 1024 * 1024;
export const MAX_ACTIVE_APP_DATA_NAMESPACE_UTF8_BYTES = 4 * 1024 * 1024;
export const MAX_ACTIVE_APP_DATA_TOTAL_UTF8_BYTES = 16 * 1024 * 1024;
export const MAX_ARCHIVED_APP_DATA_NAMESPACE_UTF8_BYTES = 8 * 1024 * 1024;
export const MAX_ARCHIVED_APP_DATA_TOTAL_UTF8_BYTES = 32 * 1024 * 1024;

export type AppDataRecord = {
  id: string;
  type: string;
  content: unknown;
  timestamp: number;
  scope?: string;
};

export type AppDataArchiveReason = 'active-count' | 'namespace-bytes' | 'aggregate-bytes' | 'manual';

export type ArchivedAppDataRecord = AppDataRecord & {
  archivedAt: number;
  archiveReason: AppDataArchiveReason;
};

export type AppDataStorage<T extends AppDataRecord = AppDataRecord> = Record<string, T[]>;
export type AppDataArchive<T extends ArchivedAppDataRecord = ArchivedAppDataRecord> = Record<string, T[]>;

export type AppDataAdmissionReceipt = {
  status: 'created' | 'updated' | 'restored' | 'rejected';
  feature: string;
  itemId: string;
  itemBytes: number;
  activeBytes: number;
  archivedBytes: number;
  archived: Array<{ feature: string; itemId: string; reason: AppDataArchiveReason }>;
  reason?: 'item-too-large' | 'not-serializable' | 'archive-budget-exceeded' | 'not-found';
};

const encoder = new TextEncoder();

export function appDataUtf8Bytes(value: unknown): number {
  try {
    const serialized = JSON.stringify(value);
    return typeof serialized === 'string' ? encoder.encode(serialized).byteLength : Number.POSITIVE_INFINITY;
  } catch {
    return Number.POSITIVE_INFINITY;
  }
}

export function appDataStorageBytes(storage: Record<string, readonly AppDataRecord[]>): number {
  return Object.values(storage).reduce(
    (total, items) => total + items.reduce((sum, item) => sum + appDataUtf8Bytes(item), 0),
    0,
  );
}

export function appDataNamespaceBytes(items: readonly AppDataRecord[]): number {
  return items.reduce((total, item) => total + appDataUtf8Bytes(item), 0);
}

function cloneBuckets<T extends AppDataRecord>(storage: Record<string, readonly T[]>): Record<string, T[]> {
  return Object.fromEntries(Object.entries(storage).map(([feature, items]) => [feature, [...items]]));
}

function oldestCandidate<T extends AppDataRecord>(
  storage: Record<string, T[]>,
  excludedFeature: string,
  excludedId: string,
  feature?: string,
) {
  return Object.entries(storage)
    .filter(([name]) => !feature || name === feature)
    .flatMap(([name, items]) => items.map((item) => ({ feature: name, item })))
    .filter(({ feature: name, item }) => !(name === excludedFeature && item.id === excludedId))
    .sort((left, right) => left.item.timestamp - right.item.timestamp || left.item.id.localeCompare(right.item.id))[0];
}

function archiveFits<T extends ArchivedAppDataRecord>(archive: Record<string, T[]>, feature: string) {
  return appDataNamespaceBytes(archive[feature] || []) <= MAX_ARCHIVED_APP_DATA_NAMESPACE_UTF8_BYTES
    && appDataStorageBytes(archive) <= MAX_ARCHIVED_APP_DATA_TOTAL_UTF8_BYTES;
}

export function planAppDataAdmission<T extends AppDataRecord>(input: {
  storage: Record<string, readonly T[]>;
  archive: Record<string, readonly ArchivedAppDataRecord[]>;
  feature: string;
  item: T;
  now: number;
  status?: 'created' | 'updated' | 'restored';
}): {
  storage: Record<string, T[]>;
  archive: AppDataArchive;
  receipt: AppDataAdmissionReceipt;
} {
  const itemBytes = appDataUtf8Bytes(input.item);
  const rejected = (reason: AppDataAdmissionReceipt['reason']) => ({
    storage: cloneBuckets(input.storage),
    archive: cloneBuckets(input.archive),
    receipt: {
      status: 'rejected' as const,
      feature: input.feature,
      itemId: input.item.id,
      itemBytes,
      activeBytes: appDataStorageBytes(input.storage),
      archivedBytes: appDataStorageBytes(input.archive),
      archived: [],
      reason,
    },
  });
  if (!Number.isFinite(itemBytes)) return rejected('not-serializable');
  if (itemBytes > MAX_APP_DATA_ITEM_UTF8_BYTES) return rejected('item-too-large');

  const storage = cloneBuckets(input.storage);
  const archive = cloneBuckets(input.archive) as AppDataArchive;
  const existing = storage[input.feature] || [];
  const existingIndex = existing.findIndex((entry) => entry.id === input.item.id);
  storage[input.feature] = existingIndex >= 0
    ? existing.map((entry, index) => (index === existingIndex ? input.item : entry))
    : [...existing, input.item];
  const archived: AppDataAdmissionReceipt['archived'] = [];

  const moveToArchive = (feature: string, item: T, reason: AppDataArchiveReason) => {
    storage[feature] = (storage[feature] || []).filter((entry) => entry.id !== item.id);
    archive[feature] = [
      ...(archive[feature] || []).filter((entry) => entry.id !== item.id),
      { ...item, archivedAt: input.now, archiveReason: reason },
    ];
    archived.push({ feature, itemId: item.id, reason });
    return archiveFits(archive, feature);
  };

  while ((storage[input.feature] || []).length > MAX_ACTIVE_APP_DATA_ITEMS_PER_NAMESPACE) {
    const candidate = oldestCandidate(storage, input.feature, input.item.id, input.feature);
    if (!candidate || !moveToArchive(candidate.feature, candidate.item, 'active-count')) return rejected('archive-budget-exceeded');
  }
  while (appDataNamespaceBytes(storage[input.feature] || []) > MAX_ACTIVE_APP_DATA_NAMESPACE_UTF8_BYTES) {
    const candidate = oldestCandidate(storage, input.feature, input.item.id, input.feature);
    if (!candidate || !moveToArchive(candidate.feature, candidate.item, 'namespace-bytes')) return rejected('archive-budget-exceeded');
  }
  while (appDataStorageBytes(storage) > MAX_ACTIVE_APP_DATA_TOTAL_UTF8_BYTES) {
    const candidate = oldestCandidate(storage, input.feature, input.item.id);
    if (!candidate || !moveToArchive(candidate.feature, candidate.item, 'aggregate-bytes')) return rejected('archive-budget-exceeded');
  }

  return {
    storage,
    archive,
    receipt: {
      status: input.status || (existingIndex >= 0 ? 'updated' : 'created'),
      feature: input.feature,
      itemId: input.item.id,
      itemBytes,
      activeBytes: appDataStorageBytes(storage),
      archivedBytes: appDataStorageBytes(archive),
      archived,
    },
  };
}

export function planAppDataArchive<T extends AppDataRecord>(input: {
  storage: Record<string, readonly T[]>;
  archive: Record<string, readonly ArchivedAppDataRecord[]>;
  feature: string;
  itemId: string;
  now: number;
}) {
  const item = (input.storage[input.feature] || []).find((entry) => entry.id === input.itemId);
  if (!item) {
    return {
      storage: cloneBuckets(input.storage),
      archive: cloneBuckets(input.archive) as AppDataArchive,
      receipt: {
        status: 'rejected' as const,
        feature: input.feature,
        itemId: input.itemId,
        itemBytes: 0,
        activeBytes: appDataStorageBytes(input.storage),
        archivedBytes: appDataStorageBytes(input.archive),
        archived: [],
        reason: 'not-found' as const,
      },
    };
  }
  const storage = cloneBuckets(input.storage);
  const archive = cloneBuckets(input.archive) as AppDataArchive;
  storage[input.feature] = storage[input.feature].filter((entry) => entry.id !== item.id);
  archive[input.feature] = [
    ...(archive[input.feature] || []).filter((entry) => entry.id !== item.id),
    { ...item, archivedAt: input.now, archiveReason: 'manual' },
  ];
  if (!archiveFits(archive, input.feature)) {
    return {
      storage: cloneBuckets(input.storage),
      archive: cloneBuckets(input.archive) as AppDataArchive,
      receipt: {
        status: 'rejected' as const,
        feature: input.feature,
        itemId: item.id,
        itemBytes: appDataUtf8Bytes(item),
        activeBytes: appDataStorageBytes(input.storage),
        archivedBytes: appDataStorageBytes(input.archive),
        archived: [],
        reason: 'archive-budget-exceeded' as const,
      },
    };
  }
  return {
    storage,
    archive,
    receipt: {
      status: 'updated' as const,
      feature: input.feature,
      itemId: item.id,
      itemBytes: appDataUtf8Bytes(item),
      activeBytes: appDataStorageBytes(storage),
      archivedBytes: appDataStorageBytes(archive),
      archived: [{ feature: input.feature, itemId: item.id, reason: 'manual' as const }],
    },
  };
}
