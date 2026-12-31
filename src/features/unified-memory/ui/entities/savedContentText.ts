/** Display only an explicitly retained text field from the saved-file envelope.
 * Never guess text from arbitrary provider fields or parse a partial JSON span.
 * The complete span and original remain available separately. */
export function savedContentText(span:string,structured=false):string|null{
  const start=span.trimStart();
  // A page of a longer JSON original can start mid-object. That's source structure, not reading text.
  if(/^[}\],\s]*"[^"\n]+"\s*:/.test(start))return null;
  if(!start.startsWith('{')&&!start.startsWith('['))return structured?null:span;
  try {
    const value=JSON.parse(span);
    const content=value?.content;
    if(typeof content==='string')return content;
    if(typeof content?.data==='string')return content.data;
    if(typeof content?.data?.text==='string')return content.data.text;
    if(typeof content?.text==='string')return content.text;
    // Fields the app's own record owners write: a note's body, a memo's transcript, a receipt's summary.
    for(const field of [content?.body,content?.transcript,content?.summary])if(typeof field==='string'&&field.trim())return field;
  } catch {/* A paged source span may contain only part of its JSON original. */}
  return null;
}
