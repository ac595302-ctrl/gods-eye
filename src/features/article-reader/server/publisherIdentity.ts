export type PublisherArticleIdentity = {
    url: string;
    canonicalUrl?: string | null;
    headline?: string | null;
};
const heading = (value: unknown) => typeof value === 'string' ? value.normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase() : '';
function page(value: unknown, base: string) {
    if (typeof value !== 'string')
        return '';
    try {
        const url = new URL(value, base);
        if (!/^https?:$/.test(url.protocol))
            return '';
        url.hash = '';
        for(const key of [...url.searchParams.keys()])if(/^(?:utm_.+|fbclid|gclid|mc_cid|mc_eid)$/i.test(key))url.searchParams.delete(key);
        return url.href.replace(/\/$/, '');
    }
    catch {
        return '';
    }
}
/** A publisher declaration is evidence for review, not a redirect or an alias. */
export function observedPublisherCanonicalUrl(values: readonly string[], fetchedUrl: string) {
    if (!values.length) return undefined;
    const fetched = new URL(fetchedUrl);
    const urls = new Set<string>();
    for (const value of values) {
        if (!value.trim() || value.length > 2000) return undefined;
        let declared: URL;
        try { declared = new URL(value, fetched); }
        catch { return undefined; }
        if (!/^https?:$/.test(declared.protocol) || declared.origin !== fetched.origin || declared.username || declared.password) return undefined;
        declared.hash = '';
        if (declared.href.length > 2000) return undefined;
        urls.add(declared.href);
    }
    return urls.size === 1 ? [...urls][0] : undefined;
}

/** Metadata is evidence only for its primary article, not the longest graph node. */
export function primaryPublicArticleMetadata(node: Record<string, unknown>, identity: PublisherArticleIdentity) {
    if (node.isAccessibleForFree === false || String(node.isAccessibleForFree).toLowerCase() === 'false')
        return false;
    const main = node.mainEntityOfPage && typeof node.mainEntityOfPage === 'object' ? (node.mainEntityOfPage as Record<string, unknown>)['@id'] : node.mainEntityOfPage;
    // Graph IDs identify schema nodes, not necessarily the article's page.
    // Explicit page claims must all agree; @id is only a fallback.
    const claims = [node.url, main].map(value => page(value, identity.url)).filter(Boolean);
    const pages = claims.length ? claims : [page(node['@id'], identity.url)].filter(Boolean);
    const known = new Set([page(identity.url, identity.url), page(identity.canonicalUrl, identity.url)].filter(Boolean));
    if (pages.length)
        return pages.every(value => known.has(value));
    const expected = heading(identity.headline), actual = heading(node.headline || node.name);
    return expected.length > 12 && expected === actual;
}
