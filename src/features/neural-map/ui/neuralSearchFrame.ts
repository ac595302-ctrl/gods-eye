import {finiteVector3} from './neuralRendererLifecycle';

/** Room kept on each side of a fitted map for the names beside its outer records: 160 px on a wide stage, less on a
 * narrow one (a fixed 160 px left 850 px stages with a small map in the middle, 12 Dec 2026). */
export const fitNameRoom = (width: number) => Math.round(Math.min(160, Math.max(72, width * .11)));

/** How far the rows drawn over the top of the stage (type legend, arrangement buttons) reach down into it, in px.
 * Fit keeps the map below them: a record fitted under those rows had no room for its name (12 Dec 2026). */
export function fitTopInset(stage:Element|null|undefined){
 const area=stage?.getBoundingClientRect();if(!area||area.height<=0)return 0;
 let bottom=0;
 for(const row of stage!.closest('[data-neural-workspace]')?.querySelectorAll('.neural-type-legend, .neural-build-arrangements')??[]){
  const box=row.getBoundingClientRect();if(box.height>0&&box.top<area.top+area.height/3)bottom=Math.max(bottom,box.bottom-area.top);
 }
 return Math.round(Math.max(0,bottom));
}

// Floating record details do not resize the drawing or move its controls.
// Measure their actual overlap only when framing, never on hover or refresh.
export function readerInset(stage:HTMLElement|null|undefined){
 const drawing=stage?.getBoundingClientRect();
 const reader=stage?.closest('.neural-map-body')?.querySelector('.neural-node-details,.neural-connection-details,.desk-trace-panel')?.getBoundingClientRect();
 if(!drawing||!reader?.width||reader.left<=drawing.left+212||reader.left>=drawing.right)return 0;
 return Math.max(0,Math.ceil(drawing.right-reader.left+12));
}

/** Frame one explicitly loaded search after its layout settles. This never
 * changes node coordinates or runs for restored views, keystrokes or resize. */
export function neuralSearchFrame(nodes:readonly unknown[],width:number,height:number,labelMargin=0,topInset=0,rightInset=0){
 const points=nodes.filter(finiteVector3);if(!points.length||width<=0||height<=0)return;
 const min={x:Infinity,y:Infinity,z:Infinity},max={x:-Infinity,y:-Infinity,z:-Infinity};
 for(const point of points)for(const axis of ['x','y','z'] as const){min[axis]=Math.min(min[axis],point[axis]);max[axis]=Math.max(max[axis],point[axis]);}
 const target={x:(min.x+max.x)/2,y:(min.y+max.y)/2,z:(min.z+max.z)/2};
 // Captions are wide but short: preserve drawing space below an open Build panel.
 const verticalMargin=Math.min(labelMargin,48),inset=Math.max(0,Math.min(topInset,height*.4));
 // 0.82 of the view (0.72 before 12 Dec 2026): names sit beside their nodes now, and the label margin already keeps room
 // for them, so the fitted map uses more of the stage.
 const tangent=Math.tan(50*Math.PI/360);
 const room=Math.max(0,Math.min(width-200,rightInset));
 const offset=room/height*tangent;
 const margin=room?Math.min(labelMargin,(width-room)*.20):labelMargin;
 const vertical=tangent*.82*Math.max(.25,(height-inset-verticalMargin*2)/height);
 const horizontal=tangent*.82*Math.max(room ? .05 : .25,(width-room-margin*2)/height);
 let distance=180;
 for(const point of points)distance=Math.max(distance,point.z-target.z+Math.max((Math.abs(point.x-target.x-offset*(point.z-target.z))+14)/horizontal,(Math.abs(point.y-target.y)+14)/vertical));
 // Centre the map in the part of the stage below the top rows: the view moves up by half the inset.
 // Translate both the camera and its aim, preserving scale and the
 // straight-on view. The horizontal test above includes each point's depth.
 target.x+=offset*distance;
 const lift=inset/height*distance*tangent;
 return {position:{x:target.x,y:target.y+lift,z:target.z+distance},target:{...target,y:target.y+lift}};
}

type Point={x:number;y:number;z:number};
type ArrangementCamera={position:Point;matrixWorldInverse:{elements:ArrayLike<number>}};
/** The view for an arrangement the operator just chose, or nothing when the present view already shows every record of it
 * at a readable size (19 Dec 2026: with a side panel open, "By type" put half of its records outside the stage). */
export function neuralArrangementFrame(camera:ArrangementCamera|null|undefined,places:readonly Point[],width:number,height:number,labelMargin=0,topInset=0){
 const frame=neuralSearchFrame(places,width,height,labelMargin,topInset);if(!frame||!camera)return frame;
 const m=camera.matrixWorldInverse.elements,tall=Math.tan(50*Math.PI/360),wide=tall*width/height,top=1-2*Math.max(0,Math.min(topInset,height*.4))/height;
 const shown=places.every(({x,y,z})=>{
  const ahead=-(m[2]*x+m[6]*y+m[10]*z+m[14]);if(ahead<=0)return false;
  const across=(m[0]*x+m[4]*y+m[8]*z+m[12])/ahead/wide,up=(m[1]*x+m[5]*y+m[9]*z+m[13])/ahead/tall;
  // Reserve room for the glyph itself, its caption and the bottom controls.
  const pad=topInset>0?Math.min(.22,2*Math.min(48,labelMargin)/height):0;
  return Math.abs(across)<=.97&&up>=-.97+pad&&up<=top-pad;
 });
 const reach=(from:Point,to:Point)=>Math.hypot(from.x-to.x,from.y-to.y,from.z-to.z);
 return shown&&reach(camera.position,frame.target)<=reach(frame.position,frame.target)*1.25?undefined:frame;
}
