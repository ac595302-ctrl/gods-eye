import { objectSourceMembershipSql } from './memoryProvenanceSql';

/** Only linked situation alerts opt into this predicate. A retained alert is
 * readable while each exact parent record and every source receipt it named
 * are still live, unchanged, approved, unexpired and allowed in Alerts.
 * Nothing is deleted when that ceases to be true. */
export function linkedSituationAlertCurrentSql(alias: string, kind: 'object' | 'source'): string {
  const path = kind === 'object' ? '$.parentRecords' : '$.parentRecordPins';
  const marker = kind === 'source' ? `json_extract(${alias}.metadata_json,'$.linkedSituationAlert')=1`
    : `(json_extract(${alias}.metadata_json,'$.linkedSituationAlert')=1 OR (${alias}.canonical_key LIKE 'source-record:wm_app_data_alerts_%' AND EXISTS (
      SELECT 1 FROM intel_world_memory_object_sources linked_own
      JOIN intel_world_memory_sources linked_origin ON linked_origin.id=linked_own.source_id
      WHERE linked_own.object_id=${alias}.id AND json_extract(linked_origin.metadata_json,'$.linkedSituationAlert')=1)))`;
  const member = objectSourceMembershipSql('linked_parent', 'linked_source');
  const otherMember = objectSourceMembershipSql('linked_parent', 'linked_other');
  return `(CASE WHEN ${marker} THEN (
    COALESCE(json_type(${alias}.metadata_json,'${path}'),'')='array'
    AND json_array_length(${alias}.metadata_json,'${path}') BETWEEN 1 AND 200
    AND EXISTS (SELECT 1 FROM json_each(${alias}.metadata_json,'${path}') linked_view
      JOIN json_each(linked_view.value,'$.sources') linked_view_source
      WHERE json_extract(linked_view_source.value,'$.sourceId') LIKE 'wm_app_data_world-map-views_%')
    AND NOT EXISTS (
      SELECT 1 FROM json_each(${alias}.metadata_json,'${path}') linked_pin
      WHERE COALESCE(json_type(linked_pin.value,'$.sources'),'')<>'array'
        OR json_array_length(linked_pin.value,'$.sources') NOT BETWEEN 1 AND 2000
        OR NOT EXISTS (
          SELECT 1 FROM intel_world_memory_objects linked_parent
          WHERE linked_parent.id=json_extract(linked_pin.value,'$.objectId')
            AND linked_parent.revision=json_extract(linked_pin.value,'$.revision')
            AND linked_parent.deleted_at IS NULL AND linked_parent.review_status<>'rejected'
            AND COALESCE(linked_parent.quarantine_status,'clear')='clear'
            AND NOT EXISTS (
              SELECT 1 FROM json_each(linked_pin.value,'$.sources') linked_expected
              WHERE NOT EXISTS (
                SELECT 1 FROM intel_world_memory_sources linked_source
                WHERE linked_source.id=json_extract(linked_expected.value,'$.sourceId')
                  AND linked_source.content_hash=json_extract(linked_expected.value,'$.version')
                  AND linked_source.deleted_at IS NULL AND COALESCE(linked_source.quarantine_status,'clear')='clear'
                  AND linked_source.sensitivity IN ('public','internal') AND ${member}
                  AND json_extract(linked_source.metadata_json,'$.policyEnvelope.version')=1
                  AND json_extract(linked_source.metadata_json,'$.policyEnvelope.approvedBy')='server_policy_v1'
                  AND julianday(json_extract(linked_source.metadata_json,'$.policyEnvelope.approvedAt')) IS NOT NULL
                  AND COALESCE(json_type(linked_source.metadata_json,'$.policyEnvelope.allowedApplications'),'')='array'
                  AND EXISTS (SELECT 1 FROM json_each(linked_source.metadata_json,'$.policyEnvelope.allowedApplications') linked_app WHERE linked_app.value='alerts')
                  AND (json_type(linked_source.metadata_json,'$.policyEnvelope.expiresAt') IS NULL
                    OR json_type(linked_source.metadata_json,'$.policyEnvelope.expiresAt')='null'
                    OR julianday(json_extract(linked_source.metadata_json,'$.policyEnvelope.expiresAt'))>julianday('now'))
                  AND CASE json_extract(linked_source.metadata_json,'$.policyEnvelope.retention')
                    WHEN 'indefinite' THEN 1
                    WHEN '1_year' THEN julianday(json_extract(linked_source.metadata_json,'$.policyEnvelope.approvedAt'),'+365 days')>julianday('now')
                    WHEN '30_days' THEN julianday(json_extract(linked_source.metadata_json,'$.policyEnvelope.approvedAt'),'+30 days')>julianday('now')
                    ELSE 0 END
              )
            )
            AND NOT EXISTS (
              SELECT 1 FROM intel_world_memory_sources linked_other
              WHERE ${otherMember} AND linked_other.deleted_at IS NULL AND COALESCE(linked_other.quarantine_status,'clear')='clear'
                AND NOT EXISTS (SELECT 1 FROM json_each(linked_pin.value,'$.sources') linked_listed
                  WHERE json_extract(linked_listed.value,'$.sourceId')=linked_other.id AND json_extract(linked_listed.value,'$.version')=linked_other.content_hash)
            )
        )
    )
  ) ELSE 1 END)`;
}
