import React from 'react';
import ModalBase from '../../../components/ui/ModalBase';
import BackgroundReaderSettings from '../../article-reader/ui/BackgroundReaderSettings';
import { PublisherAccessSettings } from '../../article-reader/ui/PublisherAccess';
import { keepAnalysisDraft, keptAnalysisDraft } from '../../article-reader/ui/analysisDraft';
import SourcesNotAnswering from './SourcesNotAnswering';
import FeedPart from './FeedPart';
import { useOwnerWindow } from '../../../platform/windows/ownerWindow';
import '../../settings/ui/settingsWorkspace.css';
export default function GlobalFeedSettings({onClose}:{onClose():void}) {
  const ownerWindow=useOwnerWindow();
  // Close and Escape never drop unsaved analysis limits without a word.
  const close=()=>{if(keptAnalysisDraft()&&!ownerWindow.confirm('Close without saving your news analysis changes?'))return;keepAnalysisDraft(null);onClose();};
  return <ModalBase isOpen onClose={close} title="Global Feed settings" className="global-feed-settings" positionOffset={{x:0,y:0}} maxWidth="max-w-xl" maxHeight="max-h-[80vh]">
    <FeedPart name="The news analysis settings"><BackgroundReaderSettings/></FeedPart>
    <FeedPart name="Publisher access"><PublisherAccessSettings/></FeedPart>
    <FeedPart name="The sources that do not answer" quiet><SourcesNotAnswering/></FeedPart>
  </ModalBase>;
}
