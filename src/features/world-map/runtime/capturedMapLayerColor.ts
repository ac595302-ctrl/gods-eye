import {NEWS_CATEGORY_META,NEWS_CATEGORY_LAYER_IDS,type NewsMapCategory} from '../contracts/newsCategoryPresentation';
const newsColors=new Map(Object.entries(NEWS_CATEGORY_LAYER_IDS).map(([category,id])=>[id,NEWS_CATEGORY_META[category as NewsMapCategory].color]));
/** Layer identity, not inferred severity, confidence or a causal relationship. */
export function capturedMapLayerColor(id:string){
  if(id==='selectedConnections'||id==='gmailEvidence')return '#c4a9e7';
  if(/camera|traffic|webcam/i.test(id))return '#77cabb';
  if(/weather|quake|fire|disaster/i.test(id))return '#e5bd80';
  const news=newsColors.get(id);if(news)return news;
  const palette=['#8fbfe8','#77cabb','#e5bd80','#c4a9e7','#e6a5b2','#a6c98e'];
  let hash=0;for(const character of id)hash=(hash*31+character.charCodeAt(0))>>>0;
  return palette[hash%palette.length];
}
