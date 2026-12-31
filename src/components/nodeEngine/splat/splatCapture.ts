import {z} from 'zod';
import {LARGE_ORIGINAL_MAX_BYTES} from '../../../platform/workspace/shared/originals';

/** A Gaussian-splat capture placed in a Build (plan A1, step 2). The capture's bytes stay in the original store (the
 * large-original tier above 32 MiB); a construct refers to them by id and content hash and never copies them, and they
 * are never sent to a model. `orient` records the capture tool's axis convention so the capture stands upright. */
export const SPLAT_ORIENTS=['y-up','z-up','y-down'] as const;
export type SplatOrient=typeof SPLAT_ORIENTS[number];
const vec3=z.tuple([z.number().finite(),z.number().finite(),z.number().finite()]);
export const splatCaptureSchema=z.object({
 originalId:z.string().uuid(),sha256:z.string().regex(/^[a-f0-9]{64}$/),bytes:z.number().int().positive().max(LARGE_ORIGINAL_MAX_BYTES),
 name:z.string().trim().min(1).max(240),format:z.enum(['ply','splat','spz']),splatCount:z.number().int().positive().max(200_000_000),
 bounds:z.object({min:vec3,max:vec3}).strict().optional(),orient:z.enum(SPLAT_ORIENTS).default('y-up'),
}).strict();
export type SplatCapture=z.infer<typeof splatCaptureSchema>;

/** Converts a stored position to the app's Y-up frame. All three are rotations (no mirroring), so a capture keeps its
 * handedness: z-up turns Z to Y; y-down is a half turn about X (common for COLMAP/OpenCV-style captures). */
export function orientPosition([x,y,z]:[number,number,number],orient:SplatOrient):[number,number,number]{
 if(orient==='z-up')return [x,z,-y];
 if(orient==='y-down')return [x,-y,-z];
 return [x,y,z];
}
/** The capture's bounds in the app's frame (corner-by-corner, so a rotation keeps a valid box). */
export function orientedBounds(capture:Pick<SplatCapture,'bounds'|'orient'>){
 if(!capture.bounds)return undefined;const {min,max}=capture.bounds,low:[number,number,number]=[Infinity,Infinity,Infinity],high:[number,number,number]=[-Infinity,-Infinity,-Infinity];
 for(const x of [min[0],max[0]])for(const y of [min[1],max[1]])for(const z of [min[2],max[2]]){const p=orientPosition([x,y,z],capture.orient);for(let axis=0;axis<3;axis++){low[axis]=Math.min(low[axis],p[axis]);high[axis]=Math.max(high[axis],p[axis]);}}
 return {min:low,max:high};
}

/** The orientation a new capture starts with, from what its format says about its coordinates. 3D Gaussian splatting
 * training (.ply with Gaussian properties, and .splat converted from it) keeps the COLMAP/OpenCV camera frame, y down:
 * shown y-up, a public sample scene appeared upside down with the sky below the ground (23 Nov 2026). .spz stores
 * right-up-back, y up; a plain point cloud .ply has no stated convention, so it stays y-up. The operator can still turn
 * any capture; this is only the starting choice. */
export function defaultCaptureOrient(header:{format:string;properties?:string[]}):SplatOrient{
 if(header.format==='splat')return 'y-down';
 if(header.format==='ply'&&header.properties?.some(name=>name==='f_dc_0'||name==='rot_0'))return 'y-down';
 return 'y-up';
}
