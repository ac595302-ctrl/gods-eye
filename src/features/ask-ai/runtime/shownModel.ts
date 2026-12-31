/** The words that a model button showed last, kept with the choice on this device, so the button has them in its first frame.
 * It said "Choose model" at every start until the catalogue had answered, and then grew over the field beside it (22 Dec
 * 2026). Words only: the catalogue decides what can run and corrects them. The newest 40. */
const KEY='gods-eye:shown-models:v1',MOST=40;
const all=():Record<string,string>=>{try{const value=JSON.parse(localStorage.getItem(KEY)||'{}');return value&&typeof value==='object'&&!Array.isArray(value)?value:{};}catch{return {};}};
/** `model` and `effort` are what the person chose; empty for the default of that place. */
export const shownModelKey=(place:string,engine?:string|null,model?:string,effort?:string)=>[place,engine||'codex',model||'',effort||''].join('|');
export function shownModel(key:string):string{const words=all()[key];return typeof words==='string'?words.slice(0,160):'';}
/** Empty words forget the button: nothing is ready there. */
export function keepShownModel(key:string,words:string){
 const kept=all();if((kept[key]||'')===words)return;
 delete kept[key];if(words)kept[key]=words;
 try{localStorage.setItem(KEY,JSON.stringify(Object.fromEntries(Object.entries(kept).slice(-MOST))));}catch{/* the next start says Choose model */}
}
/** The words of the button. `listed`: the catalogue has answered with models; `waits`: it has not answered yet. */
export function shownModelWords({live,kept,chosen,waits,listed}:{live:string;kept:string;chosen:boolean;waits:boolean;listed:boolean}):string{
 if(live)return live;
 if(waits)return kept;
 const name=kept.split(' · ')[0].replace(/: (not available|choose a level)$/,'');
 return chosen&&listed&&name?name+': not available':'';
}
