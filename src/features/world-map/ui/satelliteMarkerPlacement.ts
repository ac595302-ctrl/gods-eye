/** When a satellite's map marker has to move. The models overlay draws every tick at the exact position; the
 * marker under it is only a click target, and rewriting hundreds of them each second was a main source of the
 * satellite lag. A marker stays until its satellite has moved a visible distance on screen. */
const EARTH_RADIUS=6_371_000,METRES_PER_DEGREE=111_320;
export interface MarkerPoint{lat:number;lng:number;altitude:number}
export interface MarkerView{range:number;viewportHeight:number;fov:number}

/** Metres a marker may lag at this view: under a screen pixel for a full glyph, about two for the faint ring under
 * a drawn model. Close in (under 3,000 km) there is no lag at all. `spread` (0–1, per satellite) staggers the
 * moves, so the markers do not all jump on the same tick. */
export function markerStepMetres(view:MarkerView|undefined,altitude:number,quiet:boolean,spread:number){
 if(!view||!(view.range>=3_000_000)||!(view.viewportHeight>0))return 0;
 const distance=Math.max(view.range*.25,Math.abs(view.range-altitude));
 const metresPerPixel=distance*2*Math.tan(view.fov*Math.PI/360)/view.viewportHeight;
 return metresPerPixel*(quiet?2:.75)*(.5+spread/2);
}

/** Straight-line distance between two nearby marker points, in metres, measured at the satellite's altitude. */
export function markerMoveMetres(from:MarkerPoint,to:MarkerPoint){
 const scale=METRES_PER_DEGREE*(EARTH_RADIUS+to.altitude)/EARTH_RADIUS;
 const north=(to.lat-from.lat)*scale;
 const east=((to.lng-from.lng+540)%360-180)*scale*Math.cos(to.lat*Math.PI/180);
 return Math.hypot(north,east,to.altitude-from.altitude);
}
