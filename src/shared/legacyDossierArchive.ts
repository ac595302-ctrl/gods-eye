import {z} from 'zod';

export const LEGACY_DOSSIER_ARCHIVE_PREFIX='wm_dossier_archive_v1_';
export const LEGACY_DOSSIER_PAYLOAD_PREFIX='legacy-dossier-';
export const LEGACY_DOSSIER_FIXED_NAMESPACE='legacy-dossier-archive-v1';
export const LEGACY_DOSSIER_ARCHIVE_MAX_BYTES=1024*1024;
const digest=z.string().regex(/^[a-f0-9]{64}$/);
const revision=z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
export const legacyDossierArchiveNamespace=(bodyDigest:string)=>LEGACY_DOSSIER_PAYLOAD_PREFIX+digest.parse(bodyDigest);
export const isLegacyDossierNamespace=(namespace:unknown)=>typeof namespace==='string'&&namespace.startsWith(LEGACY_DOSSIER_PAYLOAD_PREFIX);
export function isLegacyDossierSource(source:{id?:unknown;scopeKey?:unknown;metadata?:Record<string,unknown>|null;legacyDossierArchive?:unknown;legacyDossierDigest?:unknown}|null|undefined){
 return Boolean(source&&(typeof source.id==='string'&&source.id.startsWith(LEGACY_DOSSIER_ARCHIVE_PREFIX)||
  source.scopeKey==='legacy-dossier'||source.legacyDossierArchive!==undefined||source.legacyDossierDigest!==undefined||
  source.metadata?.legacyDossierArchive!==undefined||source.metadata?.legacyDossierDigest!==undefined));
}
export const legacyDossierArchiveBodySchema=z.object({
 profile:z.record(z.string(),z.unknown()).refine(profile=>typeof profile.name==='string'&&!!profile.name.trim()),
 timeline:z.array(z.unknown()),network:z.array(z.unknown()),
}).strict();
export type LegacyDossierArchiveBody=z.infer<typeof legacyDossierArchiveBodySchema>;
export const legacyDossierArchivePacketSchema=z.object({
 id:z.string().regex(/^wm_dossier_archive_v1_[a-f0-9]{64}$/),title:z.literal('Legacy dossier archive'),
 sourceApp:z.literal('report-studio'),sourceKind:z.literal('intel_run'),scopeKey:z.literal('legacy-dossier'),
 sensitivity:z.literal('restricted'),text:z.literal('Private legacy dossier archive retained in Report Studio.'),
 tags:z.array(z.literal('legacy-dossier')).length(1),labels:z.array(z.literal('Private legacy analysis')).length(1),
 metadata:z.object({legacyDossierArchive:z.literal(1),legacyDossierDigest:digest,privateTurn:z.literal(true),
  sourceRevision:digest,sourceRevisionNumber:revision}).strict(),
 policy:z.object({retention:z.literal('1_year'),allowedApplications:z.array(z.literal('report-studio')).length(1),
  modelProcessing:z.literal('prohibited'),exportPolicy:z.literal('prohibited'),piiClassification:z.literal('possible')}).strict(),
}).strict();
export type LegacyDossierArchivePacket=z.infer<typeof legacyDossierArchivePacketSchema>;
export const legacyDossierArchiveSchema=z.object({body:z.string().min(1).max(LEGACY_DOSSIER_ARCHIVE_MAX_BYTES),sha256:digest}).strict();
export type LegacyDossierArchive=z.infer<typeof legacyDossierArchiveSchema>;
export const legacyDossierRequestSchema=z.object({packet:legacyDossierArchivePacketSchema,archive:legacyDossierArchiveSchema}).strict();
export type LegacyDossierRequest=z.infer<typeof legacyDossierRequestSchema>;
/** Only a checked complete private write returns this acknowledgement. No report body is returned. */
export const legacyDossierReceiptSchema=z.object({
 status:z.literal('confirmed'),sourceId:z.string().regex(/^wm_dossier_archive_v1_[a-f0-9]{64}$/),
 revision,digest,receiptId:z.string().min(1).max(200),deliveryKey:z.string().min(1).max(200),
 contentRevision:z.string().min(1).max(64),policyRevision:z.string().min(1).max(64),generation:revision,
 expiresAt:z.string().datetime(),
}).strict();
export type LegacyDossierReceipt=z.infer<typeof legacyDossierReceiptSchema>;

export function legacyDossierArchivePacket(sessionDigest:string,revisionNumber:number,bodyDigest:string):LegacyDossierArchivePacket {
 return legacyDossierArchivePacketSchema.parse({
  id:LEGACY_DOSSIER_ARCHIVE_PREFIX+sessionDigest,title:'Legacy dossier archive',
  sourceApp:'report-studio',sourceKind:'intel_run',scopeKey:'legacy-dossier',sensitivity:'restricted',
  text:'Private legacy dossier archive retained in Report Studio.',tags:['legacy-dossier'],labels:['Private legacy analysis'],
  metadata:{legacyDossierArchive:1,legacyDossierDigest:bodyDigest,privateTurn:true,sourceRevision:bodyDigest,sourceRevisionNumber:revisionNumber},
  policy:{retention:'1_year',allowedApplications:['report-studio'],modelProcessing:'prohibited',exportPolicy:'prohibited',piiClassification:'possible'},
 });
}
