import { createCodexResearchEngine } from '../src/features/ask-ai/server/research/codexEngine';
import { compileIntelPrompt } from '../src/features/ask-ai/server/research/intelPromptCompiler';
import { defaultIntelWorkflow } from '../src/shared/intelWorkflow';

// One public-only behavioral smoke test, using existing native sign-in. The
// question deliberately does not ask the model to search or use a browser.
// No dynamic source/plugin/private-account tools are supplied.
const engine = createCodexResearchEngine({ runTimeoutMs:90_000 });
const controller = new AbortController();
const timer = setTimeout(()=>controller.abort(),90_000);
const receipts = new Map<string,string>();
try {
  const status = await engine.status(controller.signal);
  const model = status.models.find(model=>model.id==='gpt-6.1-sol');
  if (!status.authenticated || !model) throw Error('Existing native sign-in or selected qualification model is unavailable. No credential or model fallback was attempted.');
  const instructions = compileIntelPrompt({ ...defaultIntelWorkflow(),nativeExperts:false }).instructions;
  const answer = await engine.run({model:model.id,effort:model.efforts.includes('low')?'low':model.defaultEffort,
    developerInstructions:instructions,allowNativeExperts:false,tools:[],signal:controller.signal,
    callTool:async()=>{throw Error('No dynamic/private source tools are supplied.');},onText(){},
    onNativeWebSearch(trace){if(trace.state==='completed')receipts.set(trace.id,trace.summary);},
    prompt:'Research which organization standardizes 3D Tiles and how the format relates to glTF. Give a concise explanation grounded in the governing specification, with primary source links. Keep the answer under 120 words.'});
  const result={model:model.id,nativeWebItems:receipts.size,queries:[...receipts.values()],answer};
  console.log(JSON.stringify(result,null,2));
  if(!receipts.size)throw Error('Native web search was not used for this non-news research question.');
  if(!/OGC|Open Geospatial Consortium/i.test(answer) || !/https:\/\/[^\s)]*ogc\.org/i.test(answer))throw Error('The smoke answer did not identify and link the governing standards body. Tool activity alone is not a semantic pass.');
} finally { clearTimeout(timer);await engine.dispose(); }
