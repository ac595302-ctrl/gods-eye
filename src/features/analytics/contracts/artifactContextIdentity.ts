import {artifactContextSchema} from '../../../shared/investigationContext';

/** Strict schema order removes JSON property-order noise, without ignoring any
 * receipt field, input/parent order or unrecognized imported property. */
export function artifactContextsEqual(left:unknown,right:unknown):boolean{
 const a=artifactContextSchema.safeParse(left),b=artifactContextSchema.safeParse(right);
 return a.success&&b.success&&JSON.stringify(a.data)===JSON.stringify(b.data);
}
