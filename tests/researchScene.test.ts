import assert from 'node:assert/strict';
import { test } from 'node:test';
import { JSDOM } from 'jsdom';
import { RESEARCH_SCENE_CONTRACT, validateSceneResult, validSceneEvent } from '../src/shared/researchScene';
import { sceneProgramSource } from '../src/features/ask-ai/runtime/sceneProgram';
import type { ResearchView } from '../src/shared/researchView';

test('Feed scene read metadata distinguishes read attempts from retrieved candidates without leaking source URLs', () => {
  const citations = ['C1','C2','C3'].map(id=>({id,provider:'news' as const,remoteId:`private-${id}`,title:id,image:'https://publisher.example/photo',url:'https://publisher.example/story'}));
  const view:ResearchView={version:1,surface:'feed',capturedAt:1,truncated:false,note:'',nodes:[],edges:[],points:[],stories:['C1','C2','C3','C99'].map((citationId,index)=>({id:citationId,citationId,title:citationId,publisher:'Publisher',date:'',excerpt:'',hasImage:true,coverage:index===0?'publisher_page_excerpt':index===2?'indexed_article_excerpt':'feed_excerpt_only_publisher_unavailable'}))};
  const source=sceneProgramSource('return {html:JSON.stringify(data.feedReadCitationIds),state:{}};',citations,'feed',{},null,undefined,view);
  assert.deepEqual(JSON.parse(JSON.parse(new Function(source)().content).html),['C1','C2']);
  assert.doesNotMatch(source,/https:|private-C/);assert.ok(Buffer.byteLength(source)<=32*1024);
});

test('scene code/state/input contract is bounded without constraining free-form composition', () => {
  assert.match(RESEARCH_SCENE_CONTRACT, /not a chat beside a canned dashboard/);
  assert.match(RESEARCH_SCENE_CONTRACT, /No prescribed card grid or rigid answer schema/);
  assert.deepEqual(validateSceneResult({ html: '<svg/>', state: { selected: 'C1' } }), { html: '<svg/>', state: { selected: 'C1' } });
  assert.equal(validateSceneResult({ html: '<div/>', state: {}, action: 'delete' }), null);
  assert.equal(validateSceneResult({ html: 'x'.repeat(200000), state: {} }), null);
  assert.equal(validateSceneResult({ html: '<div/>', state: { text: 'x'.repeat(9000) } }), null);
  assert.equal(validateSceneResult({ html: '<div/>', state: [] }), null);
  assert.equal(validateSceneResult(Object.defineProperty({ state: {} }, 'html', { get() { throw Error('Never invoke'); } })), null);
  assert.equal(validSceneEvent({ id: 'filter:date', value: '2026' }), true);
  assert.equal(validSceneEvent({ id: 'filter', value: 'x'.repeat(2001) }), false);
  assert.equal(validSceneEvent({ id: '__', value: '0', extra: true }), false);
  assert.throws(() => sceneProgramSource('x'.repeat(33000), [], 'map', {}, null), /32 KB/);
  const source = sceneProgramSource('return {html:"<h1>custom</h1>",state:{}};', [{ id: 'C1', provider: 'news', remoteId: 'secret-remote-id', title: 'Read evidence', image: 'https://private-image.test', url: 'https://private-url.test' }], 'map', {}, null);
  assert.doesNotMatch(source, /private-image|private-url|secret-remote-id/);
  assert.match(source, /Read evidence/);
  // Trusted synthetic functions exercise both emitted program shapes; no
  // untrusted model output is evaluated in the host test process.
  for(const code of ['return {html:data.surface,state:{selected:event.value}};','function(data,state,event){return {html:data.surface,state:{selected:event.value}};}']){
    const result=new Function(sceneProgramSource(code,[],'neural',{}, {id:'select',value:'node:pilot'}))();
    assert.deepEqual(JSON.parse(result.content),{html:'neural',state:{selected:'node:pilot'}});
  }
  const many=Array.from({length:100},(_,i)=>({id:'C'+(i+1),provider:'news' as const,remoteId:String(i),title:'漢'.repeat(260),author:'漢'.repeat(120)}));
  const compact=sceneProgramSource('/* C99 */ return {html:"<p>preview</p>",state:{}};',many,'map',{},null);
  assert.ok(Buffer.byteLength(compact)<32000);assert.match(compact,/"labelsTruncated":true/);assert.ok(compact.indexOf('"id":"C99"')<compact.indexOf('"id":"C1"'),'the requested citation is retained before unrelated labels');
});

test('scene markup keeps authored composition and exact evidence controls, strips executable/network payloads', async () => {
  const dom = new JSDOM('<body/>', { url: 'http://localhost/' });
  const original = ['window','document'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
  Object.defineProperty(globalThis, 'window', { configurable: true, value: dom.window });
  Object.defineProperty(globalThis, 'document', { configurable: true, value: dom.window.document });
  try {
    const { sanitizeSceneMarkup } = await import('../src/features/ask-ai/runtime/sceneMarkup');
    const citations = [{ id: 'C1', provider: 'news' as const, remoteId: '1', title: 'Actual evidence' }];
    const html = sanitizeSceneMarkup('<style>.custom{display:grid;grid-template-columns:2fr 1fr;animation:spin 1s;filter:blur(20px);background:url(https://evil.test)}</style><svg viewBox="0 0 400 200"><g data-scene-event="select" data-scene-value="C1" role="button" tabindex="0"><circle cx="50" cy="50" r="8"/></g></svg><button data-scene-source="C1">Read evidence</button><button data-scene-source="FAKE">Fake</button><img src="https://evil.test/steal" data-scene-media="C1" onerror="fetch(1)"><script>alert(1)</script><iframe src="http://localhost"></iframe><input type="file"><a href="https://evil.test">Leave</a>', citations);
    assert.match(html, /grid-template-columns:2fr 1fr/);
    assert.match(html, /data-scene-event="select"/);
    assert.match(html, /data-scene-source="C1"/);
    const fields=dom.window.document.createElement('template');fields.innerHTML=sanitizeSceneMarkup('<label for="focus">Focus</label><select id="focus" data-scene-event="choose"><option>Shipping risk</option></select><label for="named">Ignored fallback</label><input id="named" aria-label="Authored field name"><label for="duplicate">Ambiguous name</label><input id="duplicate"><input id="duplicate">',citations);
    assert.equal(fields.content.querySelector('select')?.getAttribute('aria-label'),'Focus','clobber-protected field IDs retain the original visible label');
    assert.notEqual(fields.content.querySelector('select')?.id,'focus','DOM-clobber protection remains active');
    assert.equal(fields.content.querySelector('label')?.htmlFor,fields.content.querySelector('select')?.id,'clicking the label still targets the original field');
    assert.equal(fields.content.querySelector('input')?.getAttribute('aria-label'),'Authored field name');
    assert.equal(fields.content.querySelectorAll('input[aria-label]').length,1,'duplicate IDs do not create a fabricated association');
    assert.match(html, /data-scene-media="C1"/);
    assert.doesNotMatch(html, /evil\.test|script|onerror|iframe|href|src=|animation:|filter:|data-scene-source="FAKE"/);
    assert.match(html, /type="text"/);
    const ids=sanitizeSceneMarkup('<button data-scene-event="select" data-scene-value="node:pilot">Select record</button><button data-scene-event="filter" data-scene-value="javascript:alert(1)">Inert payload</button>',citations);
    assert.match(ids,/data-scene-value="node:pilot"/,'namespaced source IDs survive as inert event data');
    assert.match(ids,/data-scene-value="javascript:alert\(1\)"/,'an inert payload is not a URL or executable handler');
    assert.doesNotMatch(ids,/\sonclick=|href=|src=/);
    assert.match(sanitizeSceneMarkup('<svg role="img" aria-label="Evidence map"><g role="button" data-scene-event="select" data-scene-value="node:pilot" tabindex="0"><circle r="10"/></g></svg>',[]),/role="group"/,'Interactive SVG node controls are not flattened into an image');
    // Words in a drawing stay readable (22 Dec 2026): the drawing's own width goes to the style, which bounds its scale.
    const sized=sanitizeSceneMarkup('<svg viewBox="0 0 680 300"><text x="10" y="20">Oil</text></svg><button><svg viewBox="0 0 24 24"><path d="M0 0"/></svg></button><svg data-scene-map-pan="true" viewBox="320 85 320 190"><g data-scene-world-land="true"></g></svg>',[]);
    assert.equal(sized.split('ge-scroll').length,2,sized); assert.match(sized,/class="ge-scroll" style="--w:680"><svg viewBox="0 0 680 300"/);
    // A layer behind the words keeps the place and the size that the drawing gives it (26 Dec 2026: the lines of a timeline were gone).
    const layer=sanitizeSceneMarkup('<style>.links{position:absolute;inset:0}</style><div style="position:relative"><svg viewBox="0 0 680 1000" style="position:absolute;width:680px;height:100%"><path d="M0 0H9"/></svg><svg class="links" viewBox="0 0 680 1000"><path d="M0 0H9"/></svg><p>Words</p></div>',[]);
    assert.doesNotMatch(layer,/class="ge-scroll"/,layer); assert.equal(layer.split('max-width:none').length,3,layer);
    assert.match(sanitizeSceneMarkup('<svg role="img" aria-label="Static chart"><path d="M0 0L20 20"/></svg>',[]),/role="img"/,'Static graphic image semantics are preserved');
    const relief=sanitizeSceneMarkup('<svg><g data-scene-world-relief="true"></g><image href="https://evil.test/tile.jpg"/><filter id="model-filter"><feImage href="https://evil.test/tile.jpg"/></filter></svg>',[]);
    assert.match(relief,/data-scene-world-relief="true"/);assert.doesNotMatch(relief,/image|filter|href|evil\.test/,'Only an inert asset marker survives; model image URLs and filter resources do not');
    assert.match(sanitizeSceneMarkup('<svg data-scene-map-pan="true" viewBox="320 85 220 190"><g data-scene-world-land="true"></g></svg>',[]),/data-scene-map-pan="true"/);
    const unqualified=sanitizeSceneMarkup('<div data-scene-map-pan="true"></div><svg data-scene-map-pan="true"></svg><svg data-scene-map-pan="false"><g data-scene-world-land="true" data-host-world-land="true"></g></svg>',[]);
    assert.doesNotMatch(unqualified,/data-scene-map-pan|data-host-world-land/,'Only declarative geographic opt-in survives; model markup cannot forge host-qualified assets');
    const receipts=[...citations,{id:'W17',provider:'news' as const,remoteId:'native-web:fixture',title:'Public report',url:'https://example.com/report?day=10'},{id:'G1',provider:'gmail' as const,remoteId:'mail:fixture',title:'Private report',url:'https://mail.google.com/message'}];
    const links=sanitizeSceneMarkup('<a href="https://example.com/report?day=10#section" class="ge-source" onclick="fetch(1)"><strong>Read inspected reporting</strong></a><button data-scene-source="https://example.com/report?day=10">URL receipt control</button><a href="https://example.com/report?day=11">Wrong query</a><a href="https://example.com/other">Unrelated page</a><a href="https://mail.google.com/message">Private source URL</a><a href="javascript:alert(1)">Active URL</a><a href="https://user:password@example.com/report?day=10">Credentials</a><a href="http://127.0.0.1/private">Local URL</a><svg><circle href="https://example.com/report?day=10"/></svg>',receipts);
    const parsed=dom.window.document.createElement('template');parsed.innerHTML=links;
    assert.equal(parsed.content.querySelectorAll('button[data-scene-source="W17"]').length,2);
    assert.equal(parsed.content.querySelector('button')?.textContent,'Read inspected reporting');
    assert.equal(parsed.content.querySelectorAll('a,[href]').length,0,'even known links are host actions, never live frame URLs');
    assert.equal(parsed.content.querySelectorAll('button').length,2,'unknown, modified, private, active and local URLs cannot become source actions');
    assert.doesNotMatch(links,/onclick|https?:|javascript:|password/);
    // 26 Dec 2026: a real model wrote "[C1]" on its source buttons; a reader sees the name of the source. A value that is a button keeps its value.
    const named=[{id:'C1',provider:'news' as const,remoteId:'1',title:'Season file',author:'Test desk'},{id:'C2',provider:'news' as const,remoteId:'2',title:'Port notice'}];
    const wordsOf=(html:string)=>{const place=dom.window.document.createElement('template');place.innerHTML=sanitizeSceneMarkup(html,named);return place.content.textContent;};
    const press=(id:string,text:string)=>`<button data-scene-source="${id}">${text}</button>`;
    assert.equal(wordsOf(`<p>The share fell. ${press('C1','[C1]')}</p>`),'The share fell. Source: Test desk');
    assert.equal(wordsOf(`<p>Sources: ${press('C1','C1')} ${press('C2','[2]')}</p>`),'Sources: Test desk, Port notice');
    assert.equal(wordsOf(`<p>${press('C1','7')} ${press('C2','Rotterdam')} ${press('C9','[C9]')}</p>`),'7 Rotterdam [C9]');
    assert.throws(() => sanitizeSceneMarkup('<span></span>'.repeat(3001), citations), /element/);
    assert.throws(()=>sanitizeSceneMarkup('<svg><foreignObject><button data-scene-event="select">Hidden control</button></foreignObject></svg>',citations),/foreignObject is unsupported/,'Unsupported controls must not silently vanish while the scene appears certified');
  } finally { for (const [key, descriptor] of original) { if (descriptor) Object.defineProperty(globalThis,key,descriptor); else Reflect.deleteProperty(globalThis,key); } dom.window.close(); }
});
