import type {Box3,Camera} from 'three';
import type {NodeScene} from '../../../components/nodeEngine/nodeScene';

/** What the Build presentation lends to a timelapse export: draw exactly one keyed state with the same buffers,
 * shaders, shading and light as the view on screen, at a chosen size, then give the view back. The presentation owns
 * every GPU resource; this is only its remote control. */
export type BuildFrameStage={
 /** The scene on screen, and the captures drawn beside it. */
 scene:NodeScene;captures:number;
 /** Drawn units per scene unit. */
 scale:number;
 /** The arrangement on screen when the export began. */
 formation():number;
 /** Stops Play, holds the arrangement and quality controls and draws every node (no level-of-detail thinning). */
 lock(on:boolean):void;
 /** Empties the drawn nodes. `bounds` (drawn units) seeds the construct's frame, so light and framing do not drift while
  * parts are added back. */
 clear(bounds?:Box3):void;
 /** Draws a scene's nodes in one arrangement after whatever is already drawn, exactly as the view does. */
 append(data:NodeScene,formation:number):void;
 /** True once surface shading for everything appended has been baked. */
 settled():boolean;
 /** Renders this view of the construct alone at `width`×`height` and passes the canvas to `read` before the operator's
  * own view is redrawn (same task: nothing on screen changes size). False when the renderer is unavailable. */
 render(width:number,height:number,camera:Camera,read:(canvas:HTMLCanvasElement)=>void):boolean;
 /** Redraws what was on screen before the export. */
 restore():void;
 /** False once the view this stage belongs to has changed or closed. */
 alive():boolean;
};
