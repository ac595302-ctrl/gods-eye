import type { EditorLaunch } from '../../../shared/entityEditing';
import { useAppStore } from '../../../store/useAppStore';

/** Only a canonical ID crosses windows. The operator's local fields, photos
 * and source approvals are read again in the editor. */
export function launchEntityEditor(data:EditorLaunch={}){
  const title=data.section?'Connect records':data.recordId?'Edit entity':data.parentId?'Add subentity':'Add Entity';
  useAppStore.getState().openWindow('add-entity',title,data,{width:760,height:640});
}
