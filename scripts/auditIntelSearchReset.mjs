import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const read = (relative) => fs.readFileSync(path.join(root, relative), 'utf8');
const exists = (relative) => fs.existsSync(path.join(root, relative));
const fail = (message) => {
  console.error(`[intel-search-reset] ${message}`);
  process.exitCode = 1;
};

const required = [
  'src/features/intel-search/ui/index.tsx',
  'src/prompts/alco-v5/index.ts',
];
for (const file of required) if (!exists(file)) fail(`required preserved boundary is missing: ${file}`);

const retired = [
  'src/services/executeAlcoV5Search.ts',
  'src/services/executeAlcoHarnessSearch.ts',
  'src/services/alcoFastResponder.ts',
  'src/services/alcoInteractionRouter.ts',
  'src/services/alcoHarnessClient.ts',
  'src/services/alcoHarnessGatewayEffectWorkerClient.ts',
  'src/services/alcoHarnessModelPlanner.ts',
  'src/services/alcoModelEffectExecutor.ts',
  'src/services/alcoModelProviderAdapters.ts',
  'src/services/alcoLiveMessageBridge.ts',
  'src/services/alcoSearchContracts.ts',
  'src/services/alcoMemoryIntent.ts',
  'src/services/alcoMemoryFileClient.ts',
  'src/services/alcoV4Runtime.ts',
  'src/services/intelSwarmRuntimePolicy.ts',
  'src/store/useAlcoHarnessRuntimeStore.ts',
  'src/store/alcoHarnessStreamBuffers.ts',
  'src/components/intel/harness/AlcoHarnessRuntimeWorkspace.tsx',
  'src/components/intel/BrowserWorkerPanel.tsx',
  'src/components/intel/Chat.tsx',
  'src/components/intel/Blackboard.tsx',
  'src/components/intel/MeaningStateView.tsx',
  'src/components/intel/JepaNodeView.tsx',
];
for (const file of retired) if (exists(file)) fail(`retired Intel Search runtime file returned: ${file}`);

const page = read('src/features/intel-search/ui/index.tsx');
if (!page.includes('data-module-state="foundation"')) fail('Intel Search must declare its foundation state.');
if (!page.includes('data-runtime-authority="host-research-gateway"')) fail('Intel Search must use the restricted host research gateway.');
if (!page.includes('ResearchPanel')) fail('Intel Search must reuse the tested research panel.');
for (const forbidden of ['executeAlcoV5Search', 'executeAlcoHarnessSearch', 'compileSwarmManifest', 'intelRuntimeClient', 'useIntelSearchStore']) {
  if (page.includes(forbidden)) fail('Intel Search regained retired authority: ' + forbidden);
}
if (!read('src/features/ask-ai/server/research/intelPromptCompiler.ts').includes('assembleAlcoV5StaticProfile')) fail('Host V5 profile assembly is missing.');
if (!read('src/shared/intelWorkflow.ts').includes('intel-prompt-graph/v1')) fail('Versioned prompt graph validation is missing.');

const renderer = read('src/components/windows/WindowRenderer.tsx');
if (renderer.includes('AlcoHarnessRuntimeWorkspace')) fail('WindowRenderer still mounts the retired ALCO harness with Intel Search.');

const bridge = read('src/features/intel-search/runtime/execution/intelSearchBridge.ts');
for (const forbidden of [
  'executeAlcoV5Search',
  'executeAlcoHarnessSearch',
  'compileSwarmManifest',
  'intelRuntimeClient',
  'useIntelSearchStore',
]) {
  if (bridge.includes(forbidden)) fail(`inactive Intel Search bridge regained runtime dependency: ${forbidden}`);
}
if (!bridge.includes('performs no model, search, browser, memory, Swarm')) fail('inactive bridge contract marker is missing.');

if (!process.exitCode) console.log('Intel Search clean rebuild boundary audit passed.');
