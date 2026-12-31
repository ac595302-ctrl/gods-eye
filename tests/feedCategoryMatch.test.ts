import assert from 'node:assert/strict';
import {articleMatchesFeedCategory} from '../src/features/global-feed/runtime/feedCategoryMatch';
import {classifyArticleTopics} from '../src/features/global-feed/runtime/canonical-news/canonicalArticleTopics';
const article={id:'world',title:'Saudi Arabia becomes member of Arab administrative judiciary union',link:'https://example.test/world',source:'Synthetic news',image:'',pubDate:'2026-10-18',category:'WORLD',contentSnippet:'Officials announced membership of the judicial union.'};
assert.equal(articleMatchesFeedCategory(article,'TECHNOLOGY'),false,'An investigation match cannot bypass the selected category.');assert.equal(articleMatchesFeedCategory(article,'ALL'),true);assert.equal(articleMatchesFeedCategory(article,'WORLD'),true);
const ai={...article,id:'ai',title:'Saudi researchers develop artificial intelligence systems for hospitals',contentSnippet:'The artificial intelligence laboratory announced a new machine learning platform.'};const enriched={...ai,articleTopics:classifyArticleTopics(ai)};
assert.equal(articleMatchesFeedCategory(enriched,'TECHNOLOGY'),true,'Evidence-backed descendants belong to their category.');assert.equal(articleMatchesFeedCategory(enriched,'SPORTS'),false);
assert.equal(articleMatchesFeedCategory({...article,category:undefined},'TECHNOLOGY',true),true,'A legacy article loaded by this category feed keeps its category provenance.');assert.equal(articleMatchesFeedCategory({...article,category:undefined},'TECHNOLOGY'),false,'An unknown scoped article is not silently assigned the active category.');
console.log('Shared scope and category intersect, with classification ancestry and explicit legacy feed provenance.');

assert.equal(articleMatchesFeedCategory(article,'TECHNOLOGY',true),false,'An explicit unrelated classification wins over a stale selected-feed cache entry.');

const dualCategory={...article,title:'PAC profiles and outside spending',feedScopeTags:['feed-category:WORLD','feed-category:FINANCE']};
assert.equal(articleMatchesFeedCategory(dualCategory,'FINANCE',true),true,'A publisher registered in WORLD and FINANCE remains visible in its Finance feed.');
assert.equal(articleMatchesFeedCategory(dualCategory,'TECHNOLOGY',true),false,'Feed membership cannot invent another category.');
assert.equal(articleMatchesFeedCategory(dualCategory,'FINANCE'),false,'A selected-feed provenance exception never broadens unrelated scoped search results.');
// Publishers' general feeds are entered under World as a whole: what a report is about decides (runtime/reportSection.ts).
{
 const world=(title:string,contentSnippet:string,link='https://example.test/news/1')=>{const item={...article,title,contentSnippet,link,feedScopeTags:['feed-category:WORLD']};return {...item,articleTopics:classifyArticleTopics(item)};};
 const match=world('Football: late goal sends the club to the Premier League final','The soccer team won in the last minute.');
 assert.equal(articleMatchesFeedCategory(match,'WORLD',true),false,'A match report is not world news, whatever feed it came in.');
 assert.equal(articleMatchesFeedCategory(match,'SPORTS'),true);assert.equal(articleMatchesFeedCategory(match,'ALL'),true,'It stays in its own section and under All.');
 assert.equal(articleMatchesFeedCategory(world('Console network answers again','Players could not sign in for hours.','https://example.test/games/outage'),'WORLD',true),false);
 assert.equal(articleMatchesFeedCategory(world('Congress passes a bill on artificial intelligence chips','The government in China threatened retaliation, and diplomacy continues.'),'WORLD',true),true,'Politics beside technology keeps its place.');
 assert.equal(articleMatchesFeedCategory(world('Family thanks the town','They were glad.'),'WORLD',true),true,'A report whose subject is not known stays.');
}
// A correctly tagged, uncategorized article from the selected feed stays in a category
// that has no topic root (World), but topics still decide a rooted category (Politics).
{
 const {classifyArticleTopics}=await import('../src/features/global-feed/runtime/canonical-news/canonicalArticleTopics');
 const tagged={...article,category:undefined,feedScopeTags:undefined,title:'Gaza conflict and military attack in Israel',contentSnippet:'The military conflict in Gaza continued after an attack.'} as any;
 tagged.articleTopics=classifyArticleTopics({title:tagged.title,snippet:tagged.contentSnippet});
 assert.ok(tagged.articleTopics.assignments.length>0,'the fixture really is tagged');
 assert.equal(articleMatchesFeedCategory(tagged,'WORLD',true),true,'selected-feed provenance keeps it in a rootless category');
 assert.equal(articleMatchesFeedCategory(tagged,'WORLD',false),false,'without selected-feed provenance it is not invented into World');
 assert.equal(articleMatchesFeedCategory(tagged,'POLITICS',true),false,'a rooted category stays topic-decided');
}
