/** DrawingML luminance transforms operate on HSL lightness, in document order. */
export function slideColorTransform(hex:string,adjustments:Array<{kind:string;value:number}>){
 let rgb=[0,2,4].map(offset=>parseInt(hex.slice(offset,offset+2),16)/255);
 const clamp=(value:number)=>Math.max(0,Math.min(1,value));
 for(const {kind,value}of adjustments){
  const ratio=value/100000;if(!Number.isFinite(ratio))continue;
  if((kind==='shade'||kind==='tint')&&ratio>=0&&ratio<=1){rgb=rgb.map(channel=>kind==='shade'?channel*ratio:channel+(1-channel)*ratio);continue;}
  if(kind!=='lumMod'&&kind!=='lumOff'||kind==='lumMod'&&ratio<0)continue;
  const max=Math.max(...rgb),min=Math.min(...rgb),delta=max-min,light=(max+min)/2;
  const saturation=delta?delta/(1-Math.abs(2*light-1)):0;
  const hue=!delta?0:max===rgb[0]?((rgb[1]-rgb[2])/delta+6)%6:max===rgb[1]?(rgb[2]-rgb[0])/delta+2:(rgb[0]-rgb[1])/delta+4;
  const next=clamp(kind==='lumMod'?light*ratio:light+ratio),chroma=(1-Math.abs(2*next-1))*saturation,x=chroma*(1-Math.abs(hue%2-1)),base=next-chroma/2;
  const channels=hue<1?[chroma,x,0]:hue<2?[x,chroma,0]:hue<3?[0,chroma,x]:hue<4?[0,x,chroma]:hue<5?[x,0,chroma]:[chroma,0,x];
  rgb=channels.map(channel=>clamp(channel+base));
 }
 return '#'+rgb.map(value=>Math.round(value*255).toString(16).padStart(2,'0')).join('');
}
