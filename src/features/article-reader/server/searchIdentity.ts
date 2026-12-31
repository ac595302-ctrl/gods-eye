import * as cheerio from 'cheerio';
import { primaryPublicArticleMetadata } from './publisherIdentity';
const normalize = (text: string) => text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
/** A search snippet is not a verified article. Inspect the candidate page. */
export function verifyPublisherSearchIdentity(html: string, url: string, expectedHeadline: string) {
    const parsed = new URL(url);
    if (/^\/(?:news|search|tag|category|latest|archive)?\/?$/i.test(parsed.pathname))
        return false;
    const $ = cheerio.load(html), expected = normalize(expectedHeadline);
    if (expected.length < 12)
        return false;
    const headline = $('h1').first().text().trim();
    const nodes: Record<string, unknown>[] = [];
    const visit = (value: unknown, depth = 0) => { if (depth > 6 || !value || typeof value !== 'object')
        return; if (Array.isArray(value)) {
        value.slice(0, 100).forEach(node => visit(node, depth + 1));
        return;
    } const node = value as Record<string, unknown>; const types = Array.isArray(node['@type']) ? node['@type'] : [node['@type']]; if (types.some(type => /(?:^|\/)(?:NewsArticle|Article|ReportageNewsArticle|BlogPosting)$/.test(String(type))))
        nodes.push(node); if (node['@graph'])
        visit(node['@graph'], depth + 1); };
    $('script[type="application/ld+json"]').each((_, script) => { try {
        visit(JSON.parse($(script).text()));
    }
    catch { } });
    const matching = nodes.filter(node => normalize(String(node.headline || node.name || '')) === expected);
    if (matching.some(node => !primaryPublicArticleMetadata(node, { url, headline: expectedHeadline }))) return false;
    const canonical = $('link[rel="canonical"]').attr('href');
    if (canonical) {
        const clean = (value: string) => { const item = new URL(value, url); item.hash = ''; for(const key of [...item.searchParams.keys()])if(/^(?:utm_.+|fbclid|gclid|mc_cid|mc_eid)$/i.test(key))item.searchParams.delete(key); return item.href.replace(/\/$/, ''); };
        try { if (clean(canonical) !== clean(url)) return false; } catch { return false; }
    }
    return headline ? normalize(headline) === expected : matching.some(node => primaryPublicArticleMetadata(node, { url, headline: expectedHeadline }));
}
