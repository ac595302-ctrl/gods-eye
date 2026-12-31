import {memoryProvenanceSchema} from './memoryProvenance';
import { z } from "zod";

/** View filters narrow canonical reads; they never grant access. Empty isolated scope stays empty. */
export const neuralResearchScopeSchema = z
  .object({
    provenance: memoryProvenanceSchema.optional(),
    sourceIds: z.array(z.string().min(1).max(256)).max(800).optional(),
    /** Saved entity-map record boundary; it intersects, never replaces source admission. */
    objectIds: z.array(z.string().min(1).max(256)).max(200).optional(),
    /** Current displayed graph metrics and a bounded ID sample, not a canonical snapshot. */
    viewSnapshot: z.object({query:z.string().max(300).optional(),selectionLabels:z.array(z.string().max(240)).max(8).optional(),sampleStrategy:z.literal('representatives-and-spread').optional(),nodeCount:z.number().int().min(0).max(100000),linkCount:z.number().int().min(0).max(1000000),graphRevision:z.number().int().min(0),hasMore:z.boolean(),nodeIds:z.array(z.string().min(1).max(256)).max(80)}).strict().optional(),
    selectedIds: z.array(z.string().min(1).max(256)).max(8).optional(),
    /** Grouping hints; never evidence or access grants. Labels come from admitted reads. */
    viewClusters: z.array(z.object({
      id: z.string().min(1).max(160),
      nodeIds: z.array(z.string().min(1).max(256)).min(2).max(80),
      totalNodeCount: z.number().int().min(2).max(100000).optional(),
      membershipTruncated: z.boolean().optional(),
      basis: z.enum(['structural','dataset','source','domain']),
      method: z.enum(['weighted-community','semantic-fallback']).optional(),
      relevance:z.enum(['event','coverage','context']).optional(),
      edgeCount: z.number().int().nonnegative().max(200000),
      density: z.number().min(0).max(1),
    }).strict()).max(8).optional(),
    storyFocus:z.object({clusterId:z.string().min(1).max(160),leadObjectId:z.string().min(1).max(256),isolated:z.boolean()}).strict().optional(),
    focusedClusterId: z.string().min(1).max(160).optional(),
  })
  .strict().superRefine((scope,context)=>{
    if(new Set(scope.viewClusters?.flatMap(cluster=>cluster.nodeIds)).size>200)context.addIssue({code:'custom',message:'Cluster context is bounded to 200 unique record IDs.',path:['viewClusters']});
    if(scope.storyFocus&&scope.storyFocus.clusterId!==scope.focusedClusterId)context.addIssue({code:'custom',message:'Story must identify the currently focused cluster.',path:['storyFocus']});
    if(scope.focusedClusterId&&!scope.viewClusters?.some(cluster=>cluster.id===scope.focusedClusterId))context.addIssue({code:'custom',message:'Focused cluster must belong to this view.',path:['focusedClusterId']});
  });
export type NeuralResearchScope = z.infer<typeof neuralResearchScopeSchema>;
