import {decodeHtmlText} from '../../../shared/htmlText';

/** Keep the compact renderer name separate from the retained reading caption. */
export function neuralNodeCaption(node:{id:string;name?:string;entity?:{name?:string;metadata?:Record<string,unknown>}}){
 const raw=node.entity?.metadata?.worldMemoryRawLabel;
 return (typeof raw==='string'&&raw.trim()?decodeHtmlText(raw):node.name||node.entity?.name||node.id).replace(/\s+/g,' ').trim().slice(0,240);
}
