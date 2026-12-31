/** The layers World Map can open in Neural Map for editing, and the check on that launch (window data is untrusted).
 * Kept apart from the edit rules because the window renderer, in the app shell, needs only this. */
export const EDITABLE_LAYERS=['airports','power-plants','conflict-events'] as const;
export type EditableLayer=typeof EDITABLE_LAYERS[number];
/** `recent` (the publisher's last N years) or `from`/`to` (a year range): the years World Map shows for the layer, so
 * Neural Map opens the same points (conflict events default to the last three years). */
export type LayerEditLaunch={layer:EditableLayer;bbox:[number,number,number,number];revision?:string;label?:string;recent?:number;from?:number;to?:number};

const year=(value:unknown)=>Number.isInteger(value)&&(value as number)>1800&&(value as number)<2200;
/** The optional fields and their checks. */
const OPTIONAL:Record<string,(value:unknown)=>boolean>={revision:value=>typeof value==='string'&&value.length<=80,label:value=>typeof value==='string'&&value.length<=160,
 recent:value=>Number.isInteger(value)&&(value as number)>=1&&(value as number)<=60,from:year,to:year};

/** What Neural Map is opened with (window data is untrusted): a known layer and a view box in degrees. */
export function parseLayerEditLaunch(value:unknown):LayerEditLaunch|null{
 const input=(value&&typeof value==='object'?value:null) as Record<string,unknown>|null;
 if(!input||Object.keys(input).some(key=>key!=='layer'&&key!=='bbox'&&!Object.hasOwn(OPTIONAL,key)))return null;
 if(!(EDITABLE_LAYERS as readonly unknown[]).includes(input.layer))return null;
 const box=input.bbox;
 if(!Array.isArray(box)||box.length!==4||!box.every(value=>typeof value==='number'&&Number.isFinite(value)))return null;
 const [west,south,east,north]=box as number[];
 if(Math.abs(west)>180||Math.abs(east)>180||Math.abs(south)>90||Math.abs(north)>90)return null;
 const launch:Record<string,unknown>={layer:input.layer,bbox:[west,south,east,north]};
 for(const key in OPTIONAL)if(input[key]!==undefined){if(!OPTIONAL[key](input[key]))return null;launch[key]=input[key];}
 return launch as LayerEditLaunch;
}
