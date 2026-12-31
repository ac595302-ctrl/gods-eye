/** Fit the actual projection of every visible record into the free rectangle.
 * Solve the horizontal and vertical frustum constraints in one pass. Unlike a
 * bounding sphere this stays tight at shallow aspect ratios, without cropping
 * a nearer record. Inputs are the renderer's positions, not a sampled layout. */
export function neuralCorpusFrame(points:readonly unknown[],width:number,height:number,
  topInset=0,bottomInset=0,rightInset=0) {
  if(!points.length||!Number.isFinite(width)||!Number.isFinite(height)||width<1||height<1)return;
  const tangent=Math.tan(50*Math.PI/360);
  const pad=Math.min(34,Math.max(12,Math.min(width,height)*.035));
  const across=2*tangent/height;
  const left=(width*.5-Math.min(width*.1,pad))*across;
  const right=left-Math.min(width*.55,Math.max(0,rightInset))*across;
  const top=(height*.5-Math.min(height*.38,pad+Math.max(0,topInset)))*across;
  const bottom=(height*.5-Math.min(height*.38,pad+Math.max(0,bottomInset)))*across;
  let minX=Infinity,minY=Infinity,maxX=-Infinity,maxY=-Infinity;
  let minZ=Infinity,maxZ=-Infinity;
  for(const point of points){
    const {x,y,z}=point as {x:number;y:number;z:number};
    if(!Number.isFinite(x)||!Number.isFinite(y)||!Number.isFinite(z))return;
    minX=Math.min(minX,x-left*z);maxX=Math.max(maxX,x+right*z);
    minY=Math.min(minY,y-bottom*z);maxY=Math.max(maxY,y+top*z);
    minZ=Math.min(minZ,z);maxZ=Math.max(maxZ,z);
  }
  const z=Math.max((maxX-minX)/(left+right),(maxY-minY)/(top+bottom),maxZ+32);
  const x=(maxX+minX+(left-right)*z)*.5, y=(maxY+minY+(bottom-top)*z)*.5;
  return {position:{x,y,z},target:{x,y,z:(minZ+maxZ)*.5}};
}
