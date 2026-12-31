/** The elevation grid World Map's terrain route answers (`/api/world-map/terrain`), decoded. Shared by the located
 * scene (3D) and the place card's relief view (2D), so the card never loads the 3D scene code. Row 0 is the north
 * edge; rows are spaced so each cell is about square in kilometres; `-32768` marks a cell no tile could give. */
export type TerrainAnswer={west:number;south:number;east:number;north:number;columns:number;rows:number;zoom:number;tiles:number;missingTiles:number;min:number;max:number;
 encoding:'int16le-metres';missing:number;metres:string;attribution:string};
export type TerrainGrid=Omit<TerrainAnswer,'metres'|'encoding'>&{metres:Int16Array};
export type OutlineLines={id:string;label:string;level:'country'|'region';lines:Array<Array<[number,number]>>};
export type TownPoint={id:string;label:string;lat:number;lng:number;population:number|null};
export type GeoBox={west:number;south:number;east:number;north:number};
export const NO_HEIGHT=-32768;

export function decodeTerrain(answer:TerrainAnswer):TerrainGrid{
 const binary=atob(answer.metres),bytes=new Uint8Array(binary.length);
 for(let index=0;index<binary.length;index++)bytes[index]=binary.charCodeAt(index);
 const metres=new Int16Array(bytes.buffer,0,Math.floor(bytes.length/2));
 if(metres.length!==answer.columns*answer.rows)throw Error('The elevation grid has the wrong size.');
 const {metres:_encoded,encoding:_encoding,...rest}=answer;
 return {...rest,metres};
}
