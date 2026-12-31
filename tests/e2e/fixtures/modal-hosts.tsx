import React from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import WindowBase from '../../../src/components/ui/WindowBase';
import GlobalModals from '../../../src/components/modals/GlobalModals';
import WindowRenderer from '../../../src/components/windows/WindowRenderer';
import ConnectorApprovalAccess from '../../../src/components/layout/ConnectorApprovalAccess';
import { useAppStore } from '../../../src/store/useAppStore';
import { VALID_RENDERED_WINDOW_APP_IDS, VALID_MODAL_APP_IDS } from '../../../src/constants/windowAppIds';
import './appStyles';
// The same global styles App.tsx loads (shared ge-btn controls and their icon sizes), so a fixture host renders like the app.
const query = new URLSearchParams(location.search), feature = query.get('feature') || 'notepad';
if (!VALID_RENDERED_WINDOW_APP_IDS.has(feature) && !VALID_MODAL_APP_IDS.has(feature)) throw Error('Unknown fixture feature.');
const width = Number(query.get('width')) || 800;
const data = VALID_MODAL_APP_IDS.has(feature) ? {id:'fixture-public-article',title:'Synthetic first-open article',link:'https://example.test/qualification',content:'Synthetic first-open content. No private source read.',source:'Fixture publisher'} : {};
const height = Number(query.get('height')) || 600;
useAppStore.setState({ activeWindowId: 'fixture', windows: [{ id: 'fixture', type: feature,
  title: `Fixture ${feature}`, isMinimized: false, isMaximized: false, zIndex: 10,
  position: { x: 24, y: 40 }, size: { width, height }, data }] });
createRoot(document.getElementById('root')!).render(<MemoryRouter><ConnectorApprovalAccess>
  {VALID_MODAL_APP_IDS.has(feature) ? <GlobalModals/> : <WindowBase windowId="fixture"><WindowRenderer windowId="fixture" type={feature} data={{}} /></WindowBase>}
</ConnectorApprovalAccess></MemoryRouter>);
