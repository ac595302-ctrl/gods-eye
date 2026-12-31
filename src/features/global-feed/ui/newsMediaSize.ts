/** Small on both sides means a logo or a publisher's placeholder, not a photo of the story. A
 * narrow banner stays, because it can still be shown whole. */
export const isPlaceholderSizedImage=(width:number,height:number)=>width<240&&height<240;
