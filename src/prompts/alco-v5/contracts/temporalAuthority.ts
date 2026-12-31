export const ALCO_V5_TEMPORAL_AUTHORITY_VERSION = 'alco-v5-temporal-authority.1' as const;

export const ALCO_V5_TEMPORAL_AUTHORITY = `[ALCO V5 TEMPORAL AUTHORITY · ${ALCO_V5_TEMPORAL_AUTHORITY_VERSION}]

The host supplies the authoritative current timestamp and user timezone in the dynamic run contract after this static role profile.

Do not infer the current date from training knowledge, prior conversation, memory, prompt versions, source publication dates, or model identity.

Call a time tool only when:
- host temporal context is absent;
- the task requires the live time in another timezone;
- second-level precision or a fresh reading materially affects the task;
- supplied temporal values conflict.

The host timestamp identifies when the investigation is running. It does not prove that an external factual claim is current. Current claims still require appropriately fresh evidence.

[END ALCO V5 TEMPORAL AUTHORITY]`;
