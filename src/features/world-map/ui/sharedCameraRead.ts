import { readCameraPicture, type PinnedCamera } from './cameraCard';

type Result = Awaited<ReturnType<typeof readCameraPicture>>;
type Flight = { owner: AbortController; value: Promise<Result>; readers: number };

export function cameraPictureKey(camera: PinnedCamera) {
  return JSON.stringify([camera.id, camera.txdot?.districtCode, camera.txdot?.icdId, camera.image]);
}

/** A folded pin, preview, player and recorder can subscribe concurrently.
 * No response cache: the last reader cancels the actual request, and a
 * subsequent read cannot reuse a stale picture or a cancelled promise. */
export function createCameraReads(fetchPicture = readCameraPicture) {
  const active = new Map<string, Flight>();
  return (camera:PinnedCamera, signal:AbortSignal): Promise<Result> => {
    if (signal.aborted) return Promise.resolve(null);
    const key = cameraPictureKey(camera);
    let current = active.get(key);
    if (!current) {
      const owner = new AbortController();
      const timeout = setTimeout(() => owner.abort(), 14_000);
      const value = fetchPicture(camera, owner.signal).catch(()=>null).finally(()=>{
        clearTimeout(timeout);
        if (active.get(key)?.owner === owner) active.delete(key);
      });
      current = {owner,value,readers:0};
      active.set(key,current);
    }
    const request = current;
    request.readers++;
    return new Promise(resolve => {
      let finished = false;
      const finish = (picture:Result) => {
        if (finished) return;
        finished = true;
        signal.removeEventListener('abort', cancel);
        if (--request.readers === 0 && active.get(key) === request) {
          active.delete(key);
          request.owner.abort();
        }
        resolve(picture);
      };
      const cancel = () => finish(null);
      signal.addEventListener('abort',cancel,{once:true});
      void request.value.then(finish);
    });
  };
}
export const sharedCameraRead = createCameraReads();
