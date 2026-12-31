import type {GraphRecord} from '../../../shared/graphHandoff';

const rad=Math.PI/180;
/** North-up azimuthal equidistant view of explicit positions. The selected
 * centre alone defines ranges. Coincident and antipodal points have no unique
 * bearing, so the last group stays in the list. No routes are interpolated. */
export function rangePlot(rows:readonly GraphRecord[],origin:number){
 const home=rows[origin]?.location;
 if(!home)return null;
 const a=home.lat*rad,ca=Math.cos(a),sa=Math.sin(a);
 let furthest=0;
 const points=rows.map(({location:p},i)=>{
  if(!p)return null;
  const b=p.lat*rad,d=(p.lng-home.lng)*rad;
  const e=Math.cos(b)*Math.sin(d),n=ca*Math.sin(b)-sa*Math.cos(b)*Math.cos(d);
  const span=Math.hypot(e,n),arc=Math.atan2(span,sa*Math.sin(b)+ca*Math.cos(b)*Math.cos(d));
  const km=arc*6371.0088;
  if(span<1e-10&&arc>Math.PI/2)return null;
  const bearing=span<1e-10||Math.abs(home.lat)===90?null:(Math.atan2(e,n)/rad+360)%360;
  furthest=Math.max(furthest,km);
  return {i,km,bearing,east:span<1e-10?0:e*km/span,north:span<1e-10?0:n*km/span};
 });
 const unit=10**Math.floor(Math.log10(Math.max(furthest,.001)));
 return {points,extent:Math.ceil(furthest/unit*2)*unit/2||unit};
}
