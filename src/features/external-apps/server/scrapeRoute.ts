import type { Express, RequestHandler } from 'express';
import * as cheerio from 'cheerio';
import { searchTerms } from '../../../platform/search/runtime/webRetrievalPolicy';
import { withHttpRequestLifetime } from '../../../server/httpRequestLifetime';
import type { safeExternalFetch as externalFetch, assertSafeExternalUrl as safeUrl } from '../../../platform/network/server/safeExternalFetch';
import type { ReaderParseService } from '../../article-reader/server/ReaderParseService';
import type { registerReaderRoutes } from '../../article-reader/server/legacyRoutes';
export interface ScrapeRouteDependencies {
  expensiveApiLimiter: RequestHandler; requireSensitiveRead: RequestHandler;
  getEnv(...names: string[]): string; assertSafeExternalUrl: typeof safeUrl; safeExternalFetch: typeof externalFetch;
  readLimitedArrayBuffer(response: Response, maxBytes: number, signal?: AbortSignal): Promise<ArrayBuffer>;
  readLimitedText(response: Response, maxBytes: number, signal?: AbortSignal): Promise<string>;
  readLimitedJson(response: Response, maxBytes: number): Promise<any>;
  readerParseService: ReaderParseService;
  readerHelpers: ReturnType<typeof registerReaderRoutes>;
}
export function registerScrapeRoute(app: Express, deps: ScrapeRouteDependencies) {
  const { expensiveApiLimiter, requireSensitiveRead, getEnv, assertSafeExternalUrl, safeExternalFetch,
    readLimitedArrayBuffer, readLimitedText, readLimitedJson, readerParseService } = deps;
  const { extractJinaReaderArticle, extractStructuredArticleFromHtml, hasMeaningfulArticleText } = deps.readerHelpers;
  // BEGIN PRESERVED SCRAPE ROUTE
  app.post("/api/scrape", expensiveApiLimiter, requireSensitiveRead, async (req, res) => {
    try {
      const { url, focus } = req.body;
      if (!url) {
        return res.status(400).json({ error: "URL is required" });
      }
      const safeUrl = await assertSafeExternalUrl(url);
      let text = "";
      let title = "";
      let extractionMethod = "";
      let contentType = "";
      let tables: string[] = [];
      let links: Array<{ label: string; url: string }> = [];
      const isSocialMedia = /(?:facebook|linkedin|twitter|x|instagram|tiktok)\.com/i.test(safeUrl);

      if (!isSocialMedia) {
        try {
          const { response } = await safeExternalFetch(safeUrl, {
            headers: {
              "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36",
              "Accept": "text/html,application/xhtml+xml,application/pdf,text/csv,application/json,application/xml;q=0.9,*/*;q=0.8",
              "Accept-Language": "en-US,en;q=0.9",
            },
          }, { timeoutMs: 12_000, maxRedirects: 5 });
          if (!response.ok) throw new Error(`Failed to fetch: ${response.status}`);

          contentType = (response.headers.get("content-type") || "").toLowerCase();
          if (contentType.includes("application/pdf") || /\.pdf(?:[?#]|$)/i.test(safeUrl)) {
            const buffer = Buffer.from(await readLimitedArrayBuffer(response, 12_000_000));
            const { PDFParse } = await import("pdf-parse");
            const parser = new PDFParse({ data: buffer });
            const parsed = await parser.getText();
            await parser.destroy();
            text = String(parsed?.text || "").trim();
            title = safeUrl.split("/").pop() || "PDF document";
            extractionMethod = "pdf-text";
          } else {
            const raw = await readLimitedText(response, 3_000_000);
            if (contentType.includes("json")) {
              try {
                text = JSON.stringify(JSON.parse(raw), null, 2);
              } catch {
                text = raw;
              }
              extractionMethod = "structured-json";
            } else if (/(?:text\/csv|tab-separated-values|application\/xml|text\/xml|text\/plain)/i.test(contentType)) {
              text = raw;
              extractionMethod = "structured-text";
            } else {
              const $ = cheerio.load(raw);
              title = $("meta[property='og:title']").attr("content") || $("title").first().text().trim();
              tables = $("table").slice(0, 12).map((_, table) => {
                const rows = $(table).find("tr").slice(0, 80).map((__, row) => {
                  const cells = $(row).find("th,td").map((___, cell) => $(cell).text().replace(/\s+/g, " ").trim()).get();
                  return cells.length ? `| ${cells.join(" | ")} |` : "";
                }).get().filter(Boolean);
                return rows.join("\n");
              }).get().filter((table) => table.length > 20);
              const focusTerms = new Set(searchTerms(focus));
              links = $("a[href]").map((_, anchor) => {
                const href = $(anchor).attr("href") || "";
                const label = $(anchor).text().replace(/\s+/g, " ").trim();
                try {
                  const resolved = new URL(href, safeUrl).toString();
                  const evidenceFile = /\.(?:pdf|csv|xlsx?|json|xml)(?:[?#]|$)/i.test(resolved);
                  const focusMatch = [...focusTerms].some((term) => `${label} ${resolved}`.toLowerCase().includes(term));
                  return evidenceFile || focusMatch ? { label: label || resolved, url: resolved } : null;
                } catch {
                  return null;
                }
              }).get().filter(Boolean).slice(0, 40) as Array<{ label: string; url: string }>;

              const readable = await withHttpRequestLifetime(req, res, signal => readerParseService.parse(raw, safeUrl, signal));
              const structured = extractStructuredArticleFromHtml(raw, safeUrl, title, "", "");
              const readableText = String(readable?.textContent || "").replace(/\n{3,}/g, "\n\n").trim();
              const structuredText = String(structured?.content || "").trim();
              const paragraphs = $("main p, article p, [role='main'] p, body p")
                .map((_, element) => $(element).text().replace(/\s+/g, " ").trim())
                .get()
                .filter((value) => value.length > 25)
                .join("\n\n");
              text = [structuredText || readableText || paragraphs, tables.length ? `DATA TABLES:\n${tables.join("\n\n")}` : ""]
                .filter(Boolean)
                .join("\n\n");
              title = structured?.title || readable?.title || title;
              extractionMethod = structured?.extractionMethod || (readableText ? "readability" : "html-structure");
            }
          }
        } catch (fetchError) {
          console.log(`Direct extraction failed for ${safeUrl}:`, fetchError);
        }
      }

      if (!hasMeaningfulArticleText(text, 220) && !isSocialMedia) {
        const jina = await extractJinaReaderArticle({
          url: safeUrl,
          fallbackTitle: title,
          fallbackContent: text,
        }).catch(() => null);
        if (jina?.content) {
          text = jina.content;
          title = jina.title || title;
          extractionMethod = jina.extractionMethod;
        }
      }

      if (!hasMeaningfulArticleText(text, 120)) {
        try {
          const exaApiKey = getEnv("EXA_API_KEY");
          if (!exaApiKey) throw new Error("Exa API key is not configured");

          const { response: exaResponse } = await safeExternalFetch('https://api.exa.ai/contents', {
            method: 'POST',
            headers: {
              'x-api-key': exaApiKey,
              'Content-Type': 'application/json'
            },
            body: JSON.stringify({
              urls: [safeUrl],
              text: { max_characters: 50000 }
            })
          }, { timeoutMs: 14_000, maxRedirects: 1 });

          if (!exaResponse.ok) {
            throw new Error(`Exa fallback failed: ${exaResponse.status}`);
          }

          const exaData = await readLimitedJson(exaResponse, 2_000_000);
          if (exaData && exaData.results && exaData.results.length > 0) {
            text = exaData.results[0].text || '';
            title = exaData.results[0].title || '';
            extractionMethod = "exa-contents";
          } else {
            throw new Error("No content from Exa");
          }
        } catch (exaError) {
          console.error(`Exa fetch failed for ${safeUrl}:`, exaError);
          console.log(`EMERGENCY LAST RESORT: Falling back to Firecrawl for ${safeUrl}...`);
          try {
            const firecrawlApiKey = getEnv("FIRECRAWL_API_KEY");
            if (!firecrawlApiKey) throw new Error("Firecrawl API key is not configured");

            const { response: firecrawlResponse } = await safeExternalFetch('https://api.firecrawl.dev/v2/scrape', {
              method: 'POST',
              headers: {
                'Authorization': `Bearer ${firecrawlApiKey}`,
                'Content-Type': 'application/json'
              },
              body: JSON.stringify({ url: safeUrl })
            }, { timeoutMs: 12_000, maxRedirects: 1 });

            if (!firecrawlResponse.ok) {
              throw new Error(`Firecrawl fallback failed: ${firecrawlResponse.status}`);
            }

            const firecrawlData = await readLimitedJson(firecrawlResponse, 3_000_000);
            if (firecrawlData && firecrawlData.success && firecrawlData.data && firecrawlData.data.markdown) {
              text = firecrawlData.data.markdown;
              title = firecrawlData.data.metadata?.title || '';
              extractionMethod = "firecrawl-markdown";
            } else {
              throw new Error("No content from Firecrawl");
            }
          } catch (firecrawlError) {
            console.error(`Firecrawl fetch failed for ${safeUrl}:`, firecrawlError);
            throw firecrawlError;
          }
        }
      }

      if (text.length > 80_000) {
        text = text.substring(0, 80_000) + "\n\n[TRUNCATED]";
      }

      res.json({
        text,
        title,
        url: safeUrl,
        contentType,
        extractionMethod,
        tables: tables.slice(0, 12),
        links,
        diagnostics: {
          textLength: text.length,
          tableCount: tables.length,
          evidenceLinkCount: links.length,
          focus: String(focus || "").slice(0, 300) || null,
        },
      });
    } catch (error) {
      console.error("Scrape error:", error);
      res.status(500).json({ error: "Failed to scrape URL" });
    }
  });

  // END PRESERVED SCRAPE ROUTE
}
