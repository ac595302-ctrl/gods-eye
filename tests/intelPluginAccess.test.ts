import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, statSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createIntelPluginAccess, intelPluginChange } from '../src/features/ask-ai/server/research/intelPluginAccess';
import { checkIntelPluginScope, intelPluginEvent, intelPluginPolicy } from '../src/features/ask-ai/server/research/intelPluginPolicy';

const id = 'connector_reader';
const items = [{ id, name: 'Reports', readTools: 1, readActions: ['Search'] }];
const owner = 'd'.repeat(64);
const other = 'a'.repeat(64);
const signal = new AbortController().signal;
const root = mkdtempSync(path.join(os.tmpdir(), 'ge-intel-plugins-'));
const file = path.join(root, 'settings.json');
try {
  let account = owner;
  const fresh = () => createIntelPluginAccess(async () => ({ owner:account, items }), file);
  const access = fresh();
  assert.equal(access.binding(),undefined);
  const first = await access.catalog(signal);
  const second = await access.catalog(signal);
  const enable = {enabled:true as const,ticket:first.ticket,selected:[id]};
  const now = Date.now;
  try {
    Date.now = () => now() + 301_000;
    assert.throws(() => access.save(enable), /Refresh/);
  } finally { Date.now = now; }
  assert.throws(() => intelPluginChange.parse({...enable,selected:[id,id]}));
  assert.throws(() => intelPluginChange.parse({...enable,selected:['other']}));
  assert.throws(() => intelPluginChange.parse({...enable,owner:other}));
  assert.throws(() => access.save({...enable,selected:['connector_gone']}), /Refresh/);
  assert.equal(access.binding(),undefined);
  let changes = 0;
  const stop = access.watch(() => { changes++; });
  assert.deepEqual(access.save(enable),{enabled:true,count:1});
  const binding = access.binding()!;
  assert.equal(changes,1);
  assert.throws(() => access.save({...enable,ticket:second.ticket}), /Refresh/);
  assert.deepEqual(access.selected(binding, other),[]);
  assert.deepEqual(access.selected(binding, owner),[id]);
  const reloaded = fresh();
  assert.deepEqual(reloaded.selected(binding,owner),[id]);
  assert.equal(statSync(file).mode & 0o777,0o600);
  assert.doesNotMatch(readFileSync(file,'utf8'),/Reports|readTools|ticket|arguments/);
  account = other;
  const otherCatalog = await access.catalog(signal);
  assert.deepEqual(otherCatalog.selected,[]);
  assert.equal(otherCatalog.enabled,false);
  assert.deepEqual(access.save({enabled:false}),{enabled:false,count:0});
  assert.equal(changes,2);
  assert.throws(() => access.save(enable), /Refresh/);
  assert.equal(access.binding(),undefined);
  assert.deepEqual(access.selected(binding,owner),[]);
  assert.equal(fresh().binding(),undefined);
  stop();
  access.invalidate();
  assert.equal(changes,2);
  const obsolete = access.catalog(signal);
  access.invalidate();
  await assert.rejects(obsolete,/Refresh/);
  writeFileSync(file,'{"enabled":true,');
  assert.deepEqual(fresh().state(),{enabled:false,count:0});

  const toolName = 'reader.search';
  const tool = { name:toolName, annotations:{readOnlyHint:true}, _meta:{connector_id:id} };
  const denied = ['launch','create','getEnvironmentVariables','get_api_keys','get_payment','request-edit-review',
    'get-design-edit-link','read_token','get_logs','voices_clone_in_browser','send_message','list_secrets','get_session'];
  const tools = { [toolName]:tool, ...Object.fromEntries(denied.map(name => ['reader.'+name,{...tool,name:'reader.'+name}])),
    'reader.fetch':{ ...tool,name:'reader.fetch',annotations:{ readOnlyHint:true,destructiveHint:true } },
    'reader.read':{ ...tool,name:'reader.read',annotations:{} },
    'reader.find':{ ...tool,name:'reader.find',_meta:{connector_id:'connector_other'} },
    'reader.get':{ ...tool,name:'reader.different' },
  };
  const app = {id, runtimeName:'Reports', enabled:true, callable:true};
  const client = {async request(method:string) {
    if (method === 'app/installed') return { apps:[app] };
    assert.equal(method,'mcpServerStatus/list');
    return { data:[{name:'codex_apps',tools}] };
  }};
  const policy = await intelPluginPolicy(client,[id]);
  assert.deepEqual([...policy.tools.keys()],[toolName]);
  assert.deepEqual(policy.items,items);
  const canva = 'connector_canva', video = 'connector_openai_video_tool';
  const readTool = (name:string, connector_id:string) => ({ name, annotations:{readOnlyHint:true}, _meta:{connector_id} });
  const mediaTools = {
    'canva.fetch': readTool('canva.fetch',canva), 'canva.search': readTool('canva.search',canva),
    'canva.create_design': readTool('canva.create_design',canva), 'canva.get_design_edit_link': readTool('canva.get_design_edit_link',canva),
    'video.video_view':readTool('video.video_view',video), 'video.create_video':readTool('video.create_video',video),
  };
  const mediaPolicy = await intelPluginPolicy({ async request(method:string) {
    if (method === 'app/installed') return { apps:[{...app,id:canva,runtimeName:'Canva'},{...app,id:video,runtimeName:'Video Understanding'}] };
    return { data:[{name:'codex_apps',tools:mediaTools}] };
  }});
  assert.deepEqual(mediaPolicy.items,[
    { id: canva, name: 'Canva', readTools: 2, readActions: ['Read text from an existing Canva design','Find existing Canva designs by keyword'] },
    { id: video, name: 'Video Understanding', readTools: 1, readActions: ['Inspect the visible and audible content of a compatible video'] },
  ]);
  assert.deepEqual([...mediaPolicy.tools.keys()],['canva.fetch','canva.search','video.video_view']);
  await checkIntelPluginScope(client,'thread1',policy);
  await assert.rejects(checkIntelPluginScope({request:async()=>({apps:[]})},'thread1',policy));
  await assert.rejects(checkIntelPluginScope({request:async()=>({apps:[app,{...app,id:'connector_else'}]})},'thread1',policy));
  const item = { id:'turn',server:'codex_apps',tool:toolName,appContext:{connectorId:id},status:'completed',arguments:'sensitive',result:'sensitive' };
  const safe = { label:'Reports',id:'turn',state:'completed' };
  assert.deepEqual(intelPluginEvent(policy,item),safe);
  assert.deepEqual(intelPluginEvent(policy,{...item,tool:'search'}),safe);
  for (const extra of [{ tool:'search', appContext:null },{appContext:{}},{appContext:{connectorId:'connector_other'}},{tool:'reader.send_message'},{server:'untrusted'},{readOnlyHint:false}])
    assert.equal(intelPluginEvent(policy,{...item,...extra}),undefined);
  console.log('Intel plugin boundaries passed: account-specific selection, stale/off, restart, restricted reads, preflight and redaction.');
} finally { rmSync(root,{recursive:true,force:true}); }
