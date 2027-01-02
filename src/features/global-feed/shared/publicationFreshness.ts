/** Only a publisher's publication time can make reporting recent. Unknown
 * times stay available at the end, and scheduled items wait for their date. */
export function publicationTime(article: { pubDate?: string }, now: number) {
  const time = Date.parse(article.pubDate || '');
  return Number.isFinite(time) && time <= now ? time : 0;
}

/** Balance publishers or interests among reports of comparable age. A lone
 * older report from a new source cannot displace a whole cohort of recent news. */
export function publicationBand(time: number, now: number) {
  if (!time) return Infinity;
  const minutes = (now - time) / 60_000;
  if (minutes < 60) return Math.floor(minutes / 15);
  if (minutes < 24 * 60) return 4 + Math.floor(minutes / 60);
  return 28 + Math.floor(minutes / (24 * 60));
}
