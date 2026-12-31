import type { Express, RequestHandler } from 'express';
import { randomBytes } from 'node:crypto';
import { RESEARCH_DISPLAY_FRAME_URL } from '../../../../shared/researchRuntimePaths';
import { RESEARCH_SCENE_PAINTS, RESEARCH_SCENE_PAPER, RESEARCH_SCENE_THEME } from '../../runtime/sceneTheme';
import { SCENE_HTML_BYTES } from '../../../../shared/researchScene';
import { lookCss } from '../../../../platform/theme/lookMarkup';
import {WORLD_RELIEF_DATA_URL_LIMIT,WORLD_RELIEF_COLOR_MATRIX} from '../../../world-map/contracts/basemap';
import {SCENE_MAP_PAN_BRIDGE} from '../../../world-map/runtime/sceneMapPanBridge';

export const RESEARCH_SCENE_FRAME_PATH = '/api/connectors/research/scene-frame.html';
/** Only this trusted event bridge runs in the renderer. Model JavaScript remains in the killable Worker. */
export const RESEARCH_SCENE_BRIDGE = String.raw`'use strict';
(() => {
  let port, token, embedded = false, renderGeneration = 0, lastHeight = 0;
  const root = document.getElementById('scene');
  const mapPan = ${SCENE_MAP_PAN_BRIDGE};
  let nativeResetRevision = -1;
  let inputTimer = 0;
  let pointerControl = null, pointerId = null, consumedPointerClick = false;
  const originalDisplay = new WeakMap();
  const mediaWrappers = new WeakMap();
  function updateMediaWrapper(image, available) {
    const parent=image.parentElement;
    // Collapse an image and its caption together, never explanatory prose or
    // source/actions. Author-controlled visibility is restored on media arrival.
    if(!parent || parent===root || parent.querySelector('button,a,input,select,textarea,[data-scene-source],[data-scene-event]')
      || Array.from(parent.children).filter(child=>child.tagName==='IMG').length!==1
      || Array.from(parent.children).some(child=>!['IMG','SMALL','FIGCAPTION'].includes(child.tagName))
      || Array.from(parent.childNodes).some(child=>child.nodeType===3 && child.textContent.trim()))return;
    if(!mediaWrappers.has(parent))mediaWrappers.set(parent,{hidden:parent.hidden,value:parent.style.getPropertyValue('display'),priority:parent.style.getPropertyPriority('display')});
    const prior=mediaWrappers.get(parent);
    parent.hidden=available?prior.hidden:true;
    if(!available)parent.style.setProperty('display','none','important');
    else if(prior.value)parent.style.setProperty('display',prior.value,prior.priority);
    else parent.style.removeProperty('display');
  }
  function send(message) { if (port) port.postMessage(Object.assign({ token }, message)); }
  function reportLayout() {
    if (!embedded || !renderGeneration) return;
    const height = Math.max(40, Math.min(2400, Math.ceil(Math.max(root.scrollHeight,root.getBoundingClientRect().height)/4)*4));
    if (height !== lastHeight) { lastHeight = height; send({type:'layout',generation:renderGeneration,height}); }
  }
  // Observe intrinsic content, not iframe viewport height. No model computation,
  // animation loop, scroll handler or polling is scheduled by this observer.
  if (typeof ResizeObserver !== 'undefined') {
    const layoutObserver = new ResizeObserver(reportLayout);
    layoutObserver.observe(root);
  }
  root.addEventListener('load', reportLayout, true);
  function updateMedia(media) {
    root.querySelectorAll('img').forEach(image => {
      if(!originalDisplay.has(image))originalDisplay.set(image,{value:image.style.getPropertyValue('display'),priority:image.style.getPropertyPriority('display')});
      const src = media[image.getAttribute('data-scene-media')];
      const available=typeof src === 'string' && /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(src) && src.length <= 1400000;
      if (available) { if(image.getAttribute('src') !== src)image.src = src; image.hidden=false;const display=originalDisplay.get(image);if(display.value)image.style.setProperty('display',display.value,display.priority);else image.style.removeProperty('display');image.loading = 'lazy'; image.decoding = 'async'; }
      else {image.hidden=true;image.style.setProperty('display','none','important');}
      updateMediaWrapper(image, available);
    });
  }
  // The value of a mark at the pointer: words that the drawing wrote for it, as text only.
  const tip = document.getElementById('tip');
  function showTip(event) {
    const mark = event.target instanceof Element ? event.target.closest('[data-tip]') : null;
    if(!mark || !root.contains(mark)){tip.hidden = true;return;}
    const words = mark.getAttribute('data-tip');
    if(tip.textContent !== words)tip.textContent = words;
    tip.hidden = !words;
    const at = event.type === 'focusin' ? mark.getBoundingClientRect() : {left:event.clientX,top:event.clientY,right:event.clientX};
    const width = tip.offsetWidth, height = tip.offsetHeight;
    const left = Math.max(8,Math.min(at.left + 14,innerWidth - width - 8)), above = at.top - height - 12;
    tip.style.transform = 'translate(' + Math.round(left) + 'px,' + Math.round(above > 4 ? above : at.top + 20) + 'px)';
  }
  root.addEventListener('pointermove', showTip, {passive:true});
  root.addEventListener('pointerdown', showTip, {passive:true});
  root.addEventListener('focusin', showTip);
  root.addEventListener('focusout', () => { tip.hidden = true; });
  document.documentElement.addEventListener('pointerleave', () => { tip.hidden = true; });
  /** This drawing as one piece of XHTML with its styles, for a picture in an exported file. Nothing here runs again. */
  function snapshot() {
    const paper = document.createElement('div');
    paper.id = 'paper'; paper.className = 'is-embedded'; paper.style.width = innerWidth + 'px';
    document.querySelectorAll('head > style').forEach(style => { if(style.media === 'not all')return; const copy = document.createElement('style'); copy.textContent = style.textContent; paper.append(copy); });
    paper.append(document.getElementById('paints').cloneNode(true), root.cloneNode(true));
    return {type:'snapshot',width:innerWidth,height:Math.ceil(Math.max(root.scrollHeight,root.getBoundingClientRect().height)),content:new XMLSerializer().serializeToString(paper)};
  }
  function emit(target) {
    const control = target.closest('[data-scene-source],[data-scene-event]');
    if (!control || !root.contains(control)) return;
    const source = control.getAttribute('data-scene-source');
    if (source) { send({ type: 'source', id: source }); return; }
    const id = control.getAttribute('data-scene-event');
    if (!/^[A-Za-z0-9:_-]{1,100}$/.test(id || '')) return;
    if(id === 'reset')mapPan.reset();
    const value = control.matches('input[type=checkbox]') ? (control.checked ? '1' : '0') : control.matches('input,select,textarea') ? String(control.value) : control.getAttribute('data-scene-value') || '';
    send({ type: 'event', event: { id, value: value.slice(0, 2000) } });
  }
  // Commit one completed primary gesture before asynchronous markup replacement
  // can swallow its compatibility click. Keyboard/AX clicks retain their path.
  root.addEventListener('pointerdown', event => {
    consumedPointerClick = false; pointerControl = null; pointerId = null;
    if(event.button !== 0 || event.target.closest('input,select,textarea'))return;
    pointerControl = event.target.closest('[data-scene-source],[data-scene-event]');
    pointerId = event.pointerId;
  });
  root.addEventListener('pointerup', event => {
    const control = event.target.closest('[data-scene-source],[data-scene-event]');
    if(event.button === 0 && event.pointerId === pointerId && control && control === pointerControl && root.contains(control)){
      consumedPointerClick = true; emit(control);
    }
    pointerControl = null; pointerId = null;
  });
  root.addEventListener('pointercancel', () => { pointerControl = null; pointerId = null; consumedPointerClick = false; });
  root.addEventListener('click', event => {
    if(event.detail > 0 && consumedPointerClick){consumedPointerClick=false;return;}
    if (event.target.closest('input,select,textarea')) return;
    emit(event.target);
  });
  root.addEventListener('keydown', event => {
    if (!['Enter', ' '].includes(event.key) || event.target.matches('button,input,select,textarea')) return;
    if (event.target.closest('[data-scene-event],[data-scene-source]')) { event.preventDefault(); emit(event.target); }
  });
  root.addEventListener('input', event => { clearTimeout(inputTimer); const target = event.target; inputTimer = setTimeout(() => emit(target), 100); });
  window.addEventListener('message', event => {
    if (event.source !== parent || event.origin !== location.origin || event.data?.type !== 'connect' || !Number.isSafeInteger(event.data.token) || event.ports.length !== 1) return;
    if (port) port.close();
    port = event.ports[0]; token = event.data.token;
    port.onmessage = event => {
      const message = event.data;
      if(message?.token === token && message.type === 'media'){updateMedia(message.media || {});return;}
      if(message?.token === token && message.type === 'snapshot'){const until=Date.now()+2000,take=()=>{if(message.width&&innerWidth!==message.width&&Date.now()<until){setTimeout(take,16);return;}send(snapshot());};Promise.allSettled(Array.from(root.querySelectorAll('img[src]')).map(image => image.decode())).then(take);return;}
      // The host shows the same drawing large or in its answer: only the page's own height rule changes.
      if(message?.token === token && message.type === 'place'){embedded = message.embedded === true;lastHeight = 0;document.documentElement.classList.toggle('is-embedded', embedded);reportLayout();return;}
      if (message?.token !== token || message.type !== 'render' || typeof message.html !== 'string' || message.html.length > ${SCENE_HTML_BYTES + 16 * 1024}) return;
      clearTimeout(inputTimer);
      pointerControl = null; pointerId = null;
      const reset = Number.isSafeInteger(message.nativeResetRevision) ? message.nativeResetRevision : 0;
      mapPan.beforeRender(reset !== nativeResetRevision); nativeResetRevision = reset;
      const scroll = [window.scrollX, window.scrollY];
      const active = document.activeElement;
      const focus = active && root.contains(active) ? {id:active.getAttribute('data-scene-event'),value:active.getAttribute('data-scene-value')} : null;
      tip.hidden = true;
      root.innerHTML = message.html;
      embedded = message.embedded === true; renderGeneration = message.generation; lastHeight = 0;
      document.documentElement.classList.toggle('is-embedded', embedded);
      document.getElementById('dark-look').media = message.look === 'dark' ? 'all' : 'not all';
      document.getElementById('paper-look').media = message.look === 'paper' ? 'all' : 'not all';
      const land = message.assets && message.assets.worldLandPaths;
      const landRoot = root.querySelector('svg [data-scene-world-land]');
      const reliefRoot=root.querySelector('svg [data-scene-world-relief]'),relief=message.assets && message.assets.worldReliefDataUrl;
      // Only the parent supplies this bounded packaged JPEG. Model markup
      // cannot set SVG image hrefs, filters or a network-capable source.
      if(reliefRoot && typeof relief==='string' && relief.length<=${WORLD_RELIEF_DATA_URL_LIMIT} && /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(relief)){
        const namespace='http://www.w3.org/2000/svg',svg=reliefRoot.closest('svg'),defs=document.createElementNS(namespace,'defs'),filter=document.createElementNS(namespace,'filter'),matrix=document.createElementNS(namespace,'feColorMatrix');
        filter.id='host-world-relief-tone';filter.setAttribute('color-interpolation-filters','sRGB');matrix.setAttribute('type','matrix');matrix.setAttribute('values',${JSON.stringify(WORLD_RELIEF_COLOR_MATRIX)});filter.append(matrix);defs.append(filter);
        const image=document.createElementNS(namespace,'image');image.setAttribute('href',relief);image.setAttribute('width','720');image.setAttribute('height','360');image.setAttribute('preserveAspectRatio','none');image.style.setProperty('filter','url(#host-world-relief-tone)','important');image.setAttribute('data-host-world-relief','true');
        if(Array.isArray(land) && land.length<=250 && land.every(path=>typeof path==='string' && /^[MmLlZz0-9.,+\s-]+$/.test(path)) && land.join('').length<=100000){const clip=document.createElementNS(namespace,'clipPath');clip.id='host-world-relief-land';for(const geometry of land){const path=document.createElementNS(namespace,'path');path.setAttribute('d',geometry);clip.append(path);}defs.append(clip);image.setAttribute('clip-path','url(#host-world-relief-land)');}
        svg.prepend(defs);reliefRoot.append(image);
      }
      if (landRoot && Array.isArray(land) && land.length <= 250 && land.every(path => typeof path === 'string' && /^[MmLlZz0-9.,+\s-]+$/.test(path)) && land.join('').length <= 100000) {
        for (const geometry of land) { const path = document.createElementNS('http://www.w3.org/2000/svg', 'path'); path.setAttribute('d', geometry); landRoot.append(path); }
        landRoot.setAttribute('data-host-world-land','true');
      }
      // Sources are inert host-reviewed actions; no links, forms, external frames or model scripts.
      mapPan.afterRender();
      updateMedia(message.media || {});
      if (focus && focus.id) { const match = Array.from(root.querySelectorAll('[data-scene-event]')).find(node => node.getAttribute('data-scene-event') === focus.id && node.getAttribute('data-scene-value')===focus.value); if (match) match.focus({ preventScroll: true }); }
      window.scrollTo(...scroll);
      reportLayout();
      send({type:'dom-committed',generation:message.generation});
      // DOM insertion is not compositor readiness. A newly painted opaque
      // iframe can otherwise acknowledge before Chromium routes pointer hits
      // into it. Two paint boundaries are finite work, never an idle loop.
      const expectedGeneration = message.generation;
      requestAnimationFrame(() => requestAnimationFrame(() => {
        if(renderGeneration === expectedGeneration)send({type:'rendered',generation:expectedGeneration});
      }));
    };
    port.start(); send({ type: 'ready' });
  });
})();`;

/** The frame's own style in both looks; the render message says which one shows. */
const FRAME_STYLE = `html,body{margin:0;min-height:100%;background:transparent;color:#d2dfec;font:14px ui-sans-serif,system-ui,sans-serif;color-scheme:dark}*{box-sizing:border-box;animation:none!important;backdrop-filter:none!important;filter:none!important}button,input,select,textarea{font:inherit}button,[role=button]{cursor:pointer}svg [role=button]{pointer-events:bounding-box}button:focus-visible,input:focus-visible,select:focus-visible,[tabindex]:focus-visible{outline:2px solid #b0cce3;outline-offset:3px}svg{max-width:100%}img{max-width:100%;height:auto}#scene{min-height:100vh;contain:layout style}.is-embedded,.is-embedded body{min-height:0}.is-embedded #scene{min-height:0;display:flow-root} @media(prefers-reduced-motion:reduce){*{transition:none!important}}${RESEARCH_SCENE_THEME}`;
const FRAME_CSS = { blue: lookCss(FRAME_STYLE, 'blue'), dark: lookCss(FRAME_STYLE, 'dark') };

export function registerResearchSceneRuntime(app: Pick<Express, 'get'>, guard: RequestHandler) {
  const displayFrame: RequestHandler = (_request, response) => {
    const nonce = randomBytes(18).toString('base64url');
    response.setHeader('Content-Type', 'text/html; charset=utf-8');
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Referrer-Policy', 'no-referrer');
    response.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    response.setHeader('Content-Security-Policy', ["default-src 'none'", `script-src 'nonce-${nonce}'`, "style-src 'unsafe-inline'", 'img-src data:', "connect-src 'none'", "frame-src 'none'", "worker-src 'none'", "font-src 'none'", "media-src 'none'", "object-src 'none'", "base-uri 'none'", "form-action 'none'", "navigate-to 'none'"].join('; '));
    response.send(`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${FRAME_CSS.blue}</style><style id="dark-look" media="not all">${FRAME_CSS.dark}</style><style id="paper-look" media="not all">${RESEARCH_SCENE_PAPER}</style></head><body>${RESEARCH_SCENE_PAINTS}<main id="scene"></main><div id="tip" role="status" hidden></div><script nonce="${nonce}">${RESEARCH_SCENE_BRIDGE}</script></body></html>`);
  };
  app.get(RESEARCH_DISPLAY_FRAME_URL, displayFrame);
  app.get(RESEARCH_SCENE_FRAME_PATH, guard, displayFrame);
}
