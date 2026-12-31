import React from 'react';import {createRoot} from 'react-dom/client';
import WorldMap from '../../../src/features/world-map/ui';
import {applyRuntimeEnv} from '../../../src/features/settings/runtime/environment/runtimeEnv';
import './appStyles';
applyRuntimeEnv({GOOGLE_MAPS_API_KEY:'synthetic-sdk-no-provider-key'});
// Google camera facade; geometry uses the actual local WebGL renderer.
createRoot(document.getElementById('root')!).render(<main style={{position:'relative',height:'100vh'}}><WorldMap/></main>);
