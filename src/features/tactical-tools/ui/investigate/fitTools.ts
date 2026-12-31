/** The tools above the form in one line that never runs over (owner, 23 Dec 2026: "the tab line must not overflow in any
 * view"). The names that have room stand in the line; the whole list is one press away under All tools. The open tool
 * is always in the line. A small window has one chooser instead (investigate.css). */
export function fitTools(widths:number[],room:number,menu:number,open:number):number[]{
 const all=widths.map((_width,index)=>index),sum=(items:number[])=>items.reduce((total,index)=>total+widths[index],0);
 if(sum(all)<=room)return all;
 const shown=[open];
 for(const index of all){if(index===open)continue;if(sum(shown)+widths[index]+menu>room)break;shown.push(index);}
 return shown.sort((a,b)=>a-b);
}
