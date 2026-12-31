import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
import {FEATURE_MANIFEST} from '../src/platform/featureManifest';
// Retirement is about reachable UI/commands, not erasing historic records or
// the Gmail types that External Apps still uses. This guard names the retired
// product capabilities and keeps supported Gmail delivery independently tested.
const features=Array.isArray(FEATURE_MANIFEST)?FEATURE_MANIFEST:Object.values(FEATURE_MANIFEST);
assert.ok(!features.some((f:any)=>['sentinel','assistant-window','ai-assistant'].includes(f.id)));
assert.ok(!features.some((f:any)=>f.hostBindings?.some((h:any)=>h.hostId==='mission-control')));
const store=readFileSync('src/store/useAppStore.ts','utf8');
for(const command of ['toggleAIAssistant','setAIAssistantFullScreen','addAIMessage','toggleHybridCognitiveLoop'])assert.ok(!store.includes(command),`${command} is no longer a live UI command`);
for(const file of ['src/components/ai/AIAssistant.tsx','src/features/sentinel/server/missionControl.ts'])assert.ok(!existsSync(file),'retired executable has no current file: '+file);
const gmail=readFileSync('src/features/external-apps/runtime/gmailClient.ts','utf8');assert.ok(gmail.includes('approval')&&gmail.includes('draft'),'supported Gmail approval and draft path remains');
console.log('sentinelStageThreeRetirement ok');
