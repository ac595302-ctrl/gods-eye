/** Called only when projecting an original for the first time. Replays
 * keep the first file metadata. No source policy is subsequently rewritten. */
export function buildingImportPolicy(view?:unknown){
  const base={retention:'indefinite' as const,piiClassification:'possible' as const};
  if(view===undefined)return {...base,exportPolicy:'restricted' as const,modelProcessing:'local_only' as const};
  if(view!=='files'&&view!=='world-map')throw Error('Invalid original viewing scope.');
  return {...base,allowedApplications:view==='files'?['files']:['files','world-map'],
    modelProcessing:'prohibited' as const,exportPolicy:'prohibited' as const};
}
