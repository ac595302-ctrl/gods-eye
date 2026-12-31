import {SportsReceiptView} from './SportsReceiptView';
import React, { useEffect } from 'react';
import Files from '../../unified-files/ui';
import { currentMemoryRequestId, MEMORY_PERF_MARKS, markMemory } from '../../../utils/memoryPerfMarks';
/** All legacy Memory launches resolve to the same canonical library. */
export default function UnifiedMemoryShell({initialQuery,launchData,windowId}:{windowId?:string;initialMemoryView?:'graph'|'catalog';initialQuery?:string;launchData?:unknown}){
 // Keep the click-to-content chain measurable for the library route.
 useEffect(() => {
  markMemory(MEMORY_PERF_MARKS.shellMounted, { route: 'database', view: 'catalog', requestId: currentMemoryRequestId() });
  markMemory(MEMORY_PERF_MARKS.routeRequest, { route: 'database', view: 'catalog', requestId: currentMemoryRequestId() });
 }, []);
 if(launchData&&typeof launchData==='object'&&'sportsReceipt' in launchData){
   const {objectId,sportsReceipt}=launchData as {objectId?:string;sportsReceipt:unknown};
   return <SportsReceiptView request={sportsReceipt} expectedId={objectId} windowId={windowId}/>;
 }
 return <Files launchData={launchData} initialQuery={initialQuery}/>;
}
