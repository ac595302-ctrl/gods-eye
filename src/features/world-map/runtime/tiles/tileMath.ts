/** Web Mercator tile arithmetic for World Map tile layers (out/world-model/STREAMING.md section 4). Pure functions:
 * no network, no rendering. */

export type TileKey={z:number;x:number;y:number};
export const tileKeyText=({z,x,y}:TileKey)=>`${z}/${x}/${y}`;
export const MAX_TILE_ZOOM=15;

/** PMTiles v3 tile ID: all tiles of lower zooms first, then the Hilbert index within the zoom. */
export function zxyToTileId(z:number,x:number,y:number){
 if(!Number.isInteger(z)||z<0||z>26)throw Error('Zoom out of range.');
 const n=2**z;
 if(!Number.isInteger(x)||!Number.isInteger(y)||x<0||y<0||x>=n||y>=n)throw Error('Tile out of range.');
 let tx=x,ty=y,d=0;
 for(let s=n/2;s>=1;s/=2){
  const rx=(tx&s)>0?1:0,ry=(ty&s)>0?1:0;
  d+=s*s*((3*rx)^ry);
  if(ry===0){if(rx===1){tx=n-1-tx;ty=n-1-ty;}const t=tx;tx=ty;ty=t;}
 }
 return (4**z-1)/3+d;
}

export function tileIdToZxy(id:number):TileKey{
 let z=0;while((4**(z+1)-1)/3<=id)z+=1;
 const n=2**z;let t=id-(4**z-1)/3,x=0,y=0;
 for(let s=1;s<n;s*=2){
  const rx=1&(t/2),ry=1&(t^rx);
  if(ry===0){if(rx===1){x=s-1-x;y=s-1-y;}const swap=x;x=y;y=swap;}
  x+=s*rx;y+=s*ry;t=Math.floor(t/4);
 }
 return {z,x,y};
}

export const parentTile=({z,x,y}:TileKey):TileKey|null=>z?{z:z-1,x:x>>1,y:y>>1}:null;

export function lngLatToTile(lng:number,lat:number,z:number):TileKey{
 const n=2**z,clamped=Math.max(-85.0511,Math.min(85.0511,lat)),rad=clamped*Math.PI/180;
 const x=Math.floor((lng+180)/360*n),y=Math.floor((1-Math.log(Math.tan(rad)+1/Math.cos(rad))/Math.PI)/2*n);
 return {z,x:((x%n)+n)%n,y:Math.max(0,Math.min(n-1,y))};
}

export type TileView={lat:number;lng:number;/** Camera distance to its target, metres. */range:number;tilt?:number;/** Vertical field of view, degrees. */fov?:number;width:number;height:number};

/** The zoom whose tiles are about 512 px across on screen: from the ground distance the view height covers. */
export function zoomForView(view:TileView,maxZoom=MAX_TILE_ZOOM){
 const fov=(view.fov||35)*Math.PI/180,metresPerPixel=2*view.range*Math.tan(fov/2)/Math.max(1,view.height);
 const atLat=40075016.686*Math.cos(Math.max(-85,Math.min(85,view.lat))*Math.PI/180);
 const z=Math.log2(atLat/(metresPerPixel*512));
 return Math.max(0,Math.min(maxZoom,Math.round(z)));
}

/** Tiles that cover the view at its zoom, nearest the centre first, with a ring around them for prefetch. Tilted views
 * look further away, so the covered ground grows with the tilt; the list is bounded, and a view that would need more
 * tiles uses the next lower zoom. */
export function tilesForView(view:TileView,input:{maxZoom?:number;maxTiles?:number;ring?:number}={}){
 const maxTiles=input.maxTiles??48,ring=input.ring??1;
 let z=zoomForView(view,input.maxZoom);
 const fov=(view.fov||35)*Math.PI/180,tilt=Math.min(75,Math.max(0,view.tilt||0))*Math.PI/180;
 // Half of the ground the view covers, metres: wider than the view height for wide windows, longer when tilted.
 const half=view.range*Math.tan(fov/2)*Math.max(1,view.width/Math.max(1,view.height))/Math.max(.25,Math.cos(tilt));
 for(;;){
  const n=2**z,degreesLat=half/111_320,degreesLng=half/(111_320*Math.max(.05,Math.cos(view.lat*Math.PI/180)));
  const corner=(lng:number,lat:number)=>lngLatToTile(lng,lat,z);
  const a=corner(view.lng-degreesLng,Math.min(85.05,view.lat+degreesLat)),b=corner(view.lng+degreesLng,Math.max(-85.05,view.lat-degreesLat));
  const centre=lngLatToTile(view.lng,view.lat,z);
  const across=degreesLng*2>=360?n:Math.min(n,((b.x-a.x+n)%n)+1),down=Math.min(n,b.y-a.y+1);
  const visible:TileKey[]=[],prefetch:TileKey[]=[];
  for(let dy=-ring;dy<down+ring;dy++)for(let dx=-ring;dx<across+ring;dx++){
   const y=a.y+dy;if(y<0||y>=n)continue;
   const x=((a.x+dx)%n+n)%n,inside=dy>=0&&dy<down&&dx>=0&&dx<across;
   (inside?visible:prefetch).push({z,x,y});
  }
  if(visible.length<=maxTiles||z===0){
   const distance=(tile:TileKey)=>Math.min(Math.abs(tile.x-centre.x),n-Math.abs(tile.x-centre.x))**2+(tile.y-centre.y)**2;
   const unique=(list:TileKey[])=>[...new Map(list.map(tile=>[tileKeyText(tile),tile])).values()].sort((p,q)=>distance(p)-distance(q));
   const shown=unique(visible),seen=new Set(shown.map(tileKeyText));
   return {zoom:z,visible:shown,prefetch:unique(prefetch).filter(tile=>!seen.has(tileKeyText(tile))).slice(0,maxTiles)};
  }
  z-=1;
 }
}
