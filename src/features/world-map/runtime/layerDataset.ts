/** What a retained map layer says about where it came from. One Memory record per dataset revision. */
export const WORLD_LAYER_CONTRACT='world-layer/v1';
export type LayerDataset={
 contract:typeof WORLD_LAYER_CONTRACT;datasetId:string;revision:string;publisher:string;measure:string;unit:string;
 licence:string;licenceUrl:string;attribution:string;sourceUrl:string;placesSourceUrl:string;retrievedAt:string;
 observed:{from:string;to:string};
 geography:{precision:'country';placement:string};
 coverage:{places:number;withValue:number;withoutValue:number;withoutLocation:number};
 original:{bytes:number;sha256:string};
};

const record=(value:unknown):Record<string,unknown>=>value&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,unknown>:{};
/** Reads a retained descriptor. A different contract version or a missing field is not guessed at. */
export function layerDataset(value:unknown):LayerDataset|undefined{
 const data=record(value);
 const text=['datasetId','revision','publisher','measure','unit','licence','sourceUrl','retrievedAt'];
 if(data.contract!==WORLD_LAYER_CONTRACT||text.some(key=>typeof data[key]!=='string'||!data[key]))return undefined;
 const coverage=record(data.coverage),observed=record(data.observed);
 if(['places','withValue','withoutValue','withoutLocation'].some(key=>!Number.isFinite(coverage[key]))||typeof observed.from!=='string'||typeof observed.to!=='string')return undefined;
 return data as LayerDataset;
}

export const datasetPeriod=(dataset:Pick<LayerDataset,'observed'>)=>dataset.observed.from===dataset.observed.to?dataset.observed.to:`${dataset.observed.from} to ${dataset.observed.to}`;
