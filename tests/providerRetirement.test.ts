import assert from "node:assert/strict";
import { normalizeProviderSelection } from "../src/platform/ai/runtime/providerSelection";
import { getModelRoute } from "../src/platform/ai/runtime/modelUtils";
import {
  createAppStorePersistedProjection,
  useAppStore,
} from "../src/store/useAppStore";
import {
  currentFeatureLabel,
  currentWindowTitle,
} from "../src/platform/featureCompatibility";
import { getEmbeddedOpenAIProviderError } from "../src/platform/ai/runtime/openAICompatibleErrors";

for (const provider of ["gemini", "groq", "openrouter"] as const) {
  assert.equal(normalizeProviderSelection(provider), provider);
}
assert.equal(
  normalizeProviderSelection(undefined),
  "gemini",
  "Fresh setup retains its default.",
);
assert.equal(
  normalizeProviderSelection("routeway"),
  "openrouter",
  "Existing supported rename remains intact.",
);
assert.equal(normalizeProviderSelection("retired-fixture"), "unconfigured");
assert.throws(
  () => getModelRoute("retired-fixture:gpt-example"),
  /no longer supported/,
);
assert.deepEqual(getModelRoute("unconfigured:selection-required"), {
  kind: "wrapped",
  provider: "unconfigured",
  model: "selection-required",
});
assert.deepEqual(getModelRoute("vendor/model:free"), {
  kind: "wrapped",
  provider: "openrouter",
  model: "vendor/model:free",
});
assert.deepEqual(getModelRoute("openai:gpt-example"), {
  kind: "wrapped",
  provider: "openai",
  model: "gpt-example",
});

const projection = createAppStorePersistedProjection();
const state = useAppStore.getState();
const projected = projection({
  ...state,
  settings: {
    ...state.settings,
    aiProvider: "retired-fixture",
    obsoleteModel: "fixture",
  } as any,
});
assert.equal(projected.settings.aiProvider, "unconfigured");
assert.equal("obsoleteModel" in projected.settings, false);
assert.equal(projected.settings.geminiModel, state.settings.geminiModel);
assert.equal(
  projected.storage,
  projection({ ...state, settings: state.settings }).storage,
);

assert.equal(currentFeatureLabel("flash-wire"), "External Apps");
assert.equal(currentWindowTitle("flash-wire", "FlashWire"), "External Apps");
assert.equal(
  currentWindowTitle("sports", "Sports Command"),
  "Global Feed · Sports",
);
assert.equal(
  currentWindowTitle("alco", "$ALCO Terminal"),
  "Global Feed · Stock Desk",
);
assert.equal(
  currentWindowTitle("flash-wire", "My investigation"),
  "My investigation",
);
const previousWindow = globalThis.window;
Object.assign(globalThis, { window: { innerWidth: 1440, innerHeight: 940 } });
const windowId = state.openWindow("flash-wire", "Flash Wire");
assert.equal(
  useAppStore.getState().windows.find((window) => window.id === windowId)
    ?.title,
  "External Apps",
);
useAppStore.getState().closeWindow(windowId);
if (previousWindow) Object.assign(globalThis, { window: previousWindow });
else delete (globalThis as any).window;

assert.equal(getEmbeddedOpenAIProviderError({ choices: [] }), null);
assert.deepEqual(
  getEmbeddedOpenAIProviderError({
    error: { message: "Quota exceeded", status: 429 },
  }),
  {
    message: "Quota exceeded",
    status: 429,
  },
);
console.log(
  "Provider retirement, route safety, settings preservation and compatibility labels passed.",
);
