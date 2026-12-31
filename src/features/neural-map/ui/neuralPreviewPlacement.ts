import type {OverlayBox} from './neuralOverlayBounds';
export type NeuralHoverPoint={x:number;y:number};
/** Two rails, minus visible controls and the hovered point. Never runs per frame. */
export function placeNeuralPreview(bounds:{width:number;height:number;boxes:OverlayBox[]},anchor?:NeuralHoverPoint){
 const width=Math.min(370,Math.max(150,bounds.width-32)),gap=12;
 const candidates=([16,Math.max(16,bounds.width-width-16)]).flatMap(left=>{
  let slots=[{top:12,bottom:bounds.height-12}];
  const blockers=[...bounds.boxes,...(anchor?[{x:anchor.x-36,y:anchor.y-36,width:72,height:72}]:[])];
  for(const box of blockers){if(box.x>=left+width+gap||box.x+box.width<=left-gap)continue;
   slots=slots.flatMap(slot=>box.y>=slot.bottom||box.y+box.height<=slot.top?[slot]:[{top:slot.top,bottom:Math.min(slot.bottom,box.y-gap)},{top:Math.max(slot.top,box.y+box.height+gap),bottom:slot.bottom}].filter(part=>part.bottom-part.top>=80));
  }
  return slots.map(slot=>({left,top:slot.top,maxHeight:slot.bottom-slot.top,score:Math.min(480,slot.bottom-slot.top)+(anchor&&((anchor.x<bounds.width/2)===(left>bounds.width/2))?30:0)}));
 }).sort((a,b)=>b.score-a.score||a.left-b.left);
 const chosen=candidates[0]||{left:16,top:12,maxHeight:Math.max(64,bounds.height-24)};
 return {...chosen,width,compact:chosen.maxHeight<480};
}
