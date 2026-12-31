import {validateEmbedding} from './embeddingSpace';

/**
 * How a vector is kept (1 December 2026).
 *
 * A unit vector of 768 numbers was stored twice as 32-bit floats: 3 KB beside its item and 3 KB in the search table, 1.6 GB
 * of a 9 GB Memory. Now it is kept once as 16-bit numbers beside its item, and the search table holds 8-bit numbers made from it:
 *
 *   kept     value x 32,767, rounded     1,536 bytes    the vector: reads, comparisons and final scores use it
 *   search   value x 400, rounded          768 bytes    finds candidates only; made again from the kept vector at any time
 *
 * Measured on the operator's 221,094 vectors: the best 100 candidates, put in order by the kept vectors, hold exactly the
 * same first 10 results as a full comparison for 60 of 60 queries; the best 40 miss one result in 600, and 8-bit numbers
 * alone give 97.9% (24,000 vectors). A scan of 96,000 rows takes 16 ms instead of 23 ms, and reads a quarter of the
 * bytes. The largest value in those vectors is 0.37, so x 400 leaves nearly all of them unclipped.
 */
const KEPT=32_767,SEARCH=400;

export function keepVector(vector:ArrayLike<number>):Buffer{
 const kept=new Int16Array(vector.length);
 for(let at=0;at<kept.length;at++)kept[at]=Math.max(-KEPT,Math.min(KEPT,Math.round(vector[at]*KEPT)));
 return Buffer.from(kept.buffer);
}

export function searchVector(vector:ArrayLike<number>):Buffer{
 const made=new Int8Array(vector.length);
 for(let at=0;at<made.length;at++)made[at]=Math.max(-127,Math.min(127,Math.round(vector[at]*SEARCH)));
 return Buffer.from(made.buffer);
}

/** A kept vector, of unit length. Rows written before December 2026 hold 32-bit floats and read the same way. */
export function readVector(stored:Buffer,dimensions:number):Float32Array{
 const bytes=stored.buffer.slice(stored.byteOffset,stored.byteOffset+stored.byteLength);
 if(bytes.byteLength===dimensions*2)return validateEmbedding(new Int16Array(bytes),dimensions);
 if(bytes.byteLength===dimensions*4)return new Float32Array(bytes);
 throw Error(`A stored vector has ${bytes.byteLength} bytes; this space has ${dimensions} dimensions.`);
}
