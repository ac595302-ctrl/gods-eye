/** Structured source retention is not a UI preview. Serialize every JSON field,
 * array entry and string; the delivery journal owns the explicit byte bound.
 * Preserve the existing credential-field exclusion. Serialization failure is a
 * capture error, never a replacement such as "[object Object]" or a depth marker.
 */
export function serializeWorldMemoryCapture(value:unknown):string {
  if(typeof value==='string')return value;
  const text=JSON.stringify(value,(key,item)=>
    /cookie|authorization|password|token|secret|api[_-]?key|credential/i.test(key)?'[redacted]':item,2);
  if(typeof text!=='string')throw Error('Structured Memory capture is not JSON-serializable. The original was not replaced with a preview.');
  return text;
}
