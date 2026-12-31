import type {StoryNode} from './NeuralFocusLabels';

/** Selects an actual retained source, without changing community membership or topology. */
export function storyLead(nodes: readonly StoryNode[], representativeIds: readonly string[] = []) {
  const documents = nodes.filter(node => node.entity?.type === 'document' && node.entity.metadata?.worldMemoryRecordType !== 'analysis');
  // The chooser, focus action and Research must choose the same source even
  // when their member arrays have a different order.
  for(const id of representativeIds){const source=documents.find(node=>node.id===id);if(source)return source;}
  return documents.slice().sort((a,b)=>a.id.localeCompare(b.id))[0];
}
