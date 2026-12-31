import {consumerDestination,type GraphConsumer} from '../../../shared/graphHandoff';
import {useDisplayGraph} from './graphArrival';

/** The current host chooses its fixed consumer. A launch is never a model prompt,
 * a document, or permission to export a copy. Missing and mismatched tickets fail closed. */
export function useGraphConsumer(ticket:unknown,kind:GraphConsumer){
  return useDisplayGraph(ticket,consumerDestination(kind),kind);
}
