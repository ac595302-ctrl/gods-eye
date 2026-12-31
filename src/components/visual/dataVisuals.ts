/** How far an outcome sits from a reference, as a colour in the app's own range: cool above, warm
 * below, quiet near it. Shared so a line and its bar in another chart read as the same outcome. */
const WARM=[232,144,120],QUIET=[176,196,210],COOL=[104,214,198],FAR=[124,172,255];
const mix=(from:number[],to:number[],share:number)=>from.map((value,index)=>Math.round(value+(to[index]-value)*share));
export function outcomeColor(tone:number,alpha=1){
 const value=Math.max(-1,Math.min(1,tone));
 const [red,green,blue]=value<0?mix(QUIET,WARM,-value):value<.6?mix(QUIET,COOL,value/.6):mix(COOL,FAR,(value-.6)/.4);
 return `rgba(${red},${green},${blue},${alpha})`;
}
/** Value against a reference: double the reference or more is 1, half or less is -1. */
export const outcomeTone=(value:number,reference:number)=>reference>0&&value>0?Math.max(-1,Math.min(1,Math.log2(value/reference))):value<=0?-1:0;

export function compactMoney(value:number,currency?:string){
 const sign=value<0?'-':'',size=Math.abs(value);
 const text=size>=1e12?`${(size/1e12).toFixed(2)}T`:size>=1e9?`${(size/1e9).toFixed(1)}B`:size>=1e6?`${(size/1e6).toFixed(1)}M`:size>=1e3?`${(size/1e3).toFixed(1)}K`:size.toFixed(2);
 return `${sign}${currency==='USD'?'$':''}${text}${currency&&currency!=='USD'?` ${currency}`:''}`;
}
