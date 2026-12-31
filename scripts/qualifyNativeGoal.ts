import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createCodexResearchEngine} from '../src/features/ask-ai/server/research/codexEngine';
if(!process.argv.includes('--native'))throw Error('Native goal qualification requires explicit --native; never runs during unit tests.');
const root=await fs.mkdtemp(path.join(os.tmpdir(),'gods-eye-native-goal-')),owner=new AbortController(),timer=setTimeout(()=>owner.abort(),90000);
const engine=createCodexResearchEngine({sessionRoot:path.join(root,'sessions'),runTimeoutMs:60000});
const session={key:crypto.randomUUID(),threadId:undefined as string|undefined,onThreadId(id:string){this.threadId=id;}};
try{
  const status=await engine.status(owner.signal),model=status.models.find(item=>item.id==='gpt-6-luna'&&item.efforts.includes('xhigh'));
  if(!status.authenticated||!model)throw Error('Existing native sign-in does not qualify Luna xhigh. No model/API fallback.');
  const before=await engine.prepareGoal!(session,'Confirm one synthetic native goal lifecycle; no external research or actions.',{model:model.id,effort:'xhigh'},owner.signal);
  if(!session.threadId||!before||before.status!=='active')throw Error('Native goal preparation was not confirmed.');
  const answer=await engine.run({session,model:model.id,effort:'xhigh',allowNativeExperts:false,mode:'default',developerInstructions:'This is an isolated goal metadata qualification with fictional supplied context. Do not search the web, delegate, use tools or take actions. Answer the supplied question in one sentence.',prompt:'A synthetic goal was just created on this owned test thread. Reply only: Native goal metadata qualification passed.',tools:[],signal:owner.signal,callTool:async()=>{throw Error('No tools in metadata qualification');},onText(){}});
  const after=await engine.goal!(session,{action:'get'},owner.signal);
  await fs.mkdir('output/ask-ai-repair/native',{recursive:true});await fs.writeFile('output/ask-ai-repair/native/goal-lifecycle.json',JSON.stringify({label:'Actual native Luna goal lifecycle on isolated synthetic context, not production evidence',model:model.id,before,answer,after},null,2));
  console.log(JSON.stringify({model:model.id,before:before.status,after:after?.status,answer,privateThreadIdPublished:false}));
}finally{clearTimeout(timer);owner.abort();await engine.dispose();await fs.rm(root,{recursive:true,force:true});}
