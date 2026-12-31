// Canonical text has been validated for XML-invalid code points. Preserve a CR
// through XML newline normalization, and never interpolate raw text in markup.
export const graphEscape = (value: unknown) => String(value??'').replace(/[&<>"'\r]/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;','\r':'&#13;'}[char]!));
