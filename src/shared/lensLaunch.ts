import {z} from 'zod';
/** A picture or source file handed from one feature to another by address. Only this app's own file routes are followed, so a window
 * launch can never make another feature fetch an outside or unrelated address. */
const own=z.string().max(600).refine(value=>/^\/api\/(lens\/pictures\/[0-9a-f-]{36}\/content(\?[\w=&%.,-]*)?|workspace\/originals\/[\w.%:-]{1,200}\/content|analytics\/sources\/[0-9a-f-]{36}\/original)$/i.test(value));
export const handedPictureSchema=z.object({url:own,name:z.string().trim().min(1).max(180)}).strict();
export type HandedPicture=z.infer<typeof handedPictureSchema>;
export const buildPictureSchema=handedPictureSchema.extend({request:z.string().trim().max(1200).default('')});
export type BuildPicture=z.infer<typeof buildPictureSchema>;
export function parseBuildPicture(value:unknown):BuildPicture|null{const parsed=buildPictureSchema.safeParse(value);return parsed.success?parsed.data:null;}
export function parseHandedPictures(value:unknown):HandedPicture[]{const parsed=z.array(handedPictureSchema).max(4).safeParse(value);return parsed.success?parsed.data:[];}
export async function fetchHandedPicture(picture:HandedPicture,signal?:AbortSignal):Promise<File>{
 const response=await fetch(picture.url,{credentials:'same-origin',signal});
 if(!response.ok)throw Error('The file is no longer open where it came from. Open it there and send it again.');
 const blob=await response.blob();
 return new File([blob],picture.name,{type:blob.type||'image/jpeg'});
}
