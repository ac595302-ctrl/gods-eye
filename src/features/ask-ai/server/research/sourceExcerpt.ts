/** Bounded discovery leaves room for publisher evidence. The original source
 * and global byte limit are untouched; UTF-8 truncation is explicit. */
export function sourceExcerpt(body: string, availableBytes: number, candidate: boolean) {
  const limit=Math.max(0,Math.min(candidate?240:7000,availableBytes));
  const encoded=Buffer.from(body.slice(0,candidate?240:7000));
  let end=Math.min(limit,encoded.length);
  while(end>0&&end<encoded.length&&(encoded[end]&0xc0)===0x80)end--;
  const text=encoded.subarray(0,end).toString('utf8');
  return {text,bytes:Buffer.byteLength(text),truncated:text.length<body.length};
}
