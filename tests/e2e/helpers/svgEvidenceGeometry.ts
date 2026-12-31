import type {Locator} from '@playwright/test';

/** Logical controls may exist while their translated symbols are off-canvas.
 * Check rendered geometry, not just accessible node/edge counts. */
export async function svgEvidenceGeometry(nodes:Locator){
  return nodes.evaluateAll(elements=>elements.map(element=>{
    const svg=element.closest('svg')!,bounds=svg.getBoundingClientRect();
    const symbols=[...element.querySelectorAll('circle,ellipse,rect,path,polygon,polyline')]
      .filter(symbol=>{const css=getComputedStyle(symbol);return css.display!=='none'&&css.visibility!=='hidden'&&Number(css.opacity)>0;})
      .map(symbol=>{const rect=symbol.getBoundingClientRect();return {width:rect.width,height:rect.height,inside:rect.width>0&&rect.height>0&&rect.left>=bounds.left-2&&rect.right<=bounds.right+2&&rect.top>=bounds.top-2&&rect.bottom<=bounds.bottom+2};});
    const labels=[...element.querySelectorAll('text')].map(label=>{
      const rect=label.getBoundingClientRect();return {text:label.textContent,inside:rect.width>0&&rect.left>=bounds.left-2&&rect.right<=bounds.right+2&&rect.top>=bounds.top-2&&rect.bottom<=bounds.bottom+2};
    });
    return {id:element.getAttribute('data-scene-value')||element.getAttribute('aria-label'),symbols,labels};
  }));
}
