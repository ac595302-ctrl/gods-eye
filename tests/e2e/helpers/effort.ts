import {expect,type Locator,type Page} from '@playwright/test';

/** The shared reasoning control is a rail (a range input named "Reasoning effort") since Codex R11-05,
 * 11 November; it replaced one button per level. Step the rail to a named level with the keyboard. */
export async function chooseEffort(scope:Page|Locator,level:string){
 const slider=scope.getByRole('slider',{name:'Reasoning effort'});
 await slider.focus();await slider.press('Home');
 for(let step=0;step<8&&await slider.getAttribute('aria-valuetext')!==level;step++)await slider.press('ArrowRight');
 await expect(slider).toHaveAttribute('aria-valuetext',level);
}
export async function expectEffort(scope:Page|Locator,level:string){
 await expect(scope.getByRole('slider',{name:'Reasoning effort'})).toHaveAttribute('aria-valuetext',level);
}
