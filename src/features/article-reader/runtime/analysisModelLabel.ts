/** Route is host-recorded provenance, not a model's self-description. */
export function readerModelLabel(route?:string|null){
  if(!route)return 'Provider not recorded';
  const [provider,...parts]=route.split(':'),model=parts.join(':').replace(/\s+/g,' ').trim().slice(0,140);
  const name=({gemini:'Gemini',groq:'Groq',openrouter:'OpenRouter',codex:'Codex'} as Record<string,string>)[provider];
  if(provider==='unconfigured')return 'No model selected';
  return name?name+(model?' · '+model:''):'Recorded engine · '+route.replace(/\s+/g,' ').slice(0,160);
}
export function readerModelStatus({running,attemptedRoute,resultRoute,configuredRoute}:{running:boolean;attemptedRoute?:string|null;resultRoute?:string|null;configuredRoute:string}){
  if(running&&attemptedRoute)return 'Requested: '+readerModelLabel(attemptedRoute);
  if(resultRoute)return 'Result from: '+readerModelLabel(resultRoute);
  if(attemptedRoute)return 'Last requested: '+readerModelLabel(attemptedRoute);
  return 'Selected: '+readerModelLabel(configuredRoute);
}
