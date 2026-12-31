
/** World Map model categories and the rules that pick one for a record. The constructs themselves are in
 * categoryModelSpecs.ts, loaded only with the overlay renderer.
 *
 * One Node Engine construct per World Map category (owner, 27 Nov 2026: "generate models for each relevant thing").
 * Each is an ordinary construct spec, so Build can open, refine and save it like any other; the map draws it once per
 * category as an instanced mesh. A model is a symbol for its category, never a picture of the place: its position comes
 * from the feed record and nothing else about the record is invented. Shapes keep to low-triangle primitives (cylinder,
 * cone, box, a short revolve) so hundreds of copies stay cheap. Units are metres, Y up, standing on y = 0. */

export type MapModelCategory='earthquake'|'volcano'|'wildfire'|'storm'|'ice'|'flood'|'natural_event'|'fire_detection'|'camera'
 |'airport'|'airfield'|'heliport'|'power_nuclear'|'power_coal'|'power_gas'|'power_thermal'|'power_hydro'|'power_wind'|'power_solar'|'power_storage'|'power_other'|'conflict_event'|'population_column';

/** World dataset rows to the model drawn for them. */
export function airportModelCategory(kind:unknown):MapModelCategory{
 return kind==='heliport'?'heliport':kind==='large_airport'||kind==='medium_airport'?'airport':'airfield';
}
// Owner, 28 Nov 2026: plants should look like what they are, and vary. Coal (and petroleum coke) and gas (and
// cogeneration, mostly gas-fired) have their own models; oil, biomass and waste keep the general fuel-burning one.
const COAL=new Set(['coal','petcoke']),GAS=new Set(['gas','cogeneration']),THERMAL=new Set(['oil','biomass','waste']);
export function powerPlantModelCategory(fuel:unknown):MapModelCategory{
 const key=String(fuel||'').trim().toLowerCase();
 return key==='nuclear'?'power_nuclear':key==='hydro'?'power_hydro':key==='wind'?'power_wind':key==='solar'?'power_solar':key==='storage'?'power_storage'
  :COAL.has(key)?'power_coal':GAS.has(key)?'power_gas':THERMAL.has(key)?'power_thermal':'power_other';
}

/** EONET categories (NASA's IDs and titles) to the model drawn for them; any other category gets the marker post. */
const EONET_CATEGORIES:Record<string,MapModelCategory>={
 'wildfires':'wildfire','severestorms':'storm','severe storms':'storm','volcanoes':'volcano','sealakeice':'ice','sea and lake ice':'ice','floods':'flood',
};
export function eonetModelCategory(category:unknown):MapModelCategory{
 return EONET_CATEGORIES[String(category||'').trim().toLowerCase()]||'natural_event';
}

/** A record to draw: its own ID, its category and the position its source gives. A measured column (population)
 * also carries its height and footprint in metres, drawn at that size rather than as a screen-sized symbol, and a
 * shade from 0 (low) to 1 (high). */
export type CategoryModelRow={id:string;category:MapModelCategory;lat:number;lng:number;heightMetres?:number;footprintMetres?:number;shade?:number};
