/** Browser fixtures carry fixed publication dates. The Feed's Published window starts at two days
 * (F-194), so suites open it at "Any date" unless a spec tests the window itself
 * (feed-day-window.spec.ts clears this preference to check the real default). */
export function fixtureDateStorage(origin:string){
 return {cookies:[],origins:[{origin,localStorage:[{name:'global-feed-day-window',value:'any'}]}]};
}
