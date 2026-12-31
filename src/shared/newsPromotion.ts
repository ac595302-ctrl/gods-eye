/** Commerce listings stay available after editorial reporting in every feed. */
export type NewsPromotionInput = { title?: string; link?: string; url?: string; contentSnippet?: string; summary?: string };
export function isPromotionalNews(article: NewsPromotionInput): boolean {
  const title = article.title || '';
  let path = '';
  try { path = new URL(article.link || article.url || '').pathname; } catch { /* A title can still identify a listing. */ }
  if (/\/(?:coupons?|promo-codes?|discount-codes?)(?:\/|$)/i.test(path)) return true;
  if (/\b(?:bond|treasury|debt)\b.{0,30}\bcoupons?\b|\bcoupons?\b.{0,30}\b(?:bond|yield|treasury)\b/i.test(title)) return false;
  // Reporting about coupons, fraud or policy is not itself a redemption listing.
  if (/\b(?:fraud|scam|lawsuit|investigation|recall|banned|ban|court|regulator)\b/i.test(title)) return false;
  return /\b(?:coupons?|promo(?:tional)? codes?|discount codes?|(?:bonus|referral) codes?|bonus bets|no.deposit bonus)\b/i.test(title)
    || /\b(?:discounts?|\d+% off|save (?:up to )?[$£€]\d+)\b/i.test(title)
      && /\b(?:january|february|march|april|may|june|july|august|september|october|november|december|\d{4}|this week|today)\b/i.test(title);
}
export function compareNewsPromotion(a: NewsPromotionInput, b: NewsPromotionInput) {
  return Number(isPromotionalNews(a)) - Number(isPromotionalNews(b));
}
export function editorialFirst<T extends NewsPromotionInput>(articles: readonly T[]): T[] {
  return [...articles].sort(compareNewsPromotion);
}
