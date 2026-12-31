import type { NeuralResearchScope } from '../../../shared/neuralResearch';
import type { NeuralCluster } from '../ui/neuralGraphTypes';
/** IDs and formation methods only. Source text and names must pass canonical
 * read policy at the host, rather than bypass it through UI context. */
export function clusterResearchContext(clusters: readonly NeuralCluster[], focusedId?: string | null): Pick<NeuralResearchScope, 'viewClusters' | 'focusedClusterId'> {
    const focused = clusters.find(cluster => cluster.id === focusedId), ordered = focused ? [focused, ...clusters.filter(cluster => cluster !== focused)] : clusters;
    const ids = new Set<string>(), viewClusters: NonNullable<NeuralResearchScope['viewClusters']> = [];
    for (const cluster of ordered) {
        if (viewClusters.length === 8)
            break;
        const all=[...new Set(cluster.nodeIds)];
        if(all.length<2)continue;
        const bounded:string[]=[];
        for(const id of all){if(bounded.length===80)break;if(!ids.has(id)&&ids.size===200)continue;bounded.push(id);ids.add(id);}
        if(bounded.length<2)continue;
        viewClusters.push({id:cluster.id,nodeIds:bounded,totalNodeCount:all.length,membershipTruncated:bounded.length<all.length,basis:cluster.basis,method:cluster.method,...(cluster.relevance?{relevance:cluster.relevance}:{}),edgeCount:cluster.edgeCount,density:cluster.density});

    }
    return { ...(viewClusters.length?{viewClusters}:{}), ...(focused && viewClusters.some(cluster => cluster.id === focused.id) ? { focusedClusterId: focused.id } : {}) };
}
