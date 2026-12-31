import { isOtherPageText, isPublisherChromeText } from '../contracts/readerTextQuality';
import { readerPage } from './readerPage';
import type { Express, RequestHandler } from 'express';
import * as cheerio from 'cheerio';
import { currentReaderSignal, readerRequestLifetime } from './requestScope';
import { internalReaderHeaders } from './internalReaderHeaders';
import { registerReaderBundleRoute } from './bundleRoute';
import { beginReaderFetchedHtmlFetch, normalizeReaderCacheKey, recallReaderFetchedHtml } from './fetchCache';
import { nprTextUrlForArticle } from './nprTextUrl';
import { publisherImageUrl, publisherSrcset } from './publisherImages';
import { primaryPublicArticleMetadata } from './publisherIdentity';
import { forSubscribers, PREVIEW_ONLY, previewReason, prunePublisherHtml, publisherArticleBodySelector, publisherAccessBarrier, publisherDescription, publisherExplicitlyPublic } from './publisherVisibility';
import { publisherAnswerReason } from './publisherAnswer';
import { verifyPublisherSearchIdentity } from './searchIdentity';
import { withHttpRequestLifetime } from '../../../server/httpRequestLifetime';
import type { ReaderParseService } from './ReaderParseService';
import type { safeExternalFetch as externalFetch, assertSafeExternalUrl as safeUrl } from '../../../platform/network/server/safeExternalFetch';
import type { resolveSportsLeague as sportsLeague } from '../../global-feed/server/sports/service';

export interface ReaderRouteDependencies {
  readerApiLimiter: RequestHandler;
  requireSensitiveRead: RequestHandler;
  serverPort: number;
  getEnv(...names: string[]): string;
  escapeArticleHtml(value: unknown): string;
  textFromHtml(value: unknown): string;
  assertSafeExternalUrl: typeof safeUrl;
  safeExternalFetch: typeof externalFetch;
  readerSafeExternalFetch(url: string, init?: RequestInit, options?: {timeoutMs?: number; maxRedirects?: number}): ReturnType<typeof externalFetch>;
  readLimitedText(response: Response, maxBytes: number, signal?: AbortSignal): Promise<string>;
  readLimitedJson(response: Response, maxBytes: number): Promise<any>;
  readerParseService: ReaderParseService;
  isGoogleNewsArticleUrl(rawUrl: string): boolean;
  resolveGoogleNewsArticleUrl(rawUrl: string): Promise<string>;
  resolveSportsLeague: typeof sportsLeague;
  resolveReaderFetchUrl(rawUrl: string, hints?: {
    fallbackTitle?: string; fallbackContent?: string; source?: string; sourceUrl?: string;
  }): Promise<{safeUrl: string; inputUrl: string; resolvedVia: string; unresolvedGoogleNews: boolean; resolvePending?: boolean}>;
}

/** Registers at the original boot position. Parser/cache/transport owners are
 * injected or shared imports; no new workers, account state or persistence. */
export function registerReaderRoutes(app: Express, deps: ReaderRouteDependencies) {
  const { readerApiLimiter, requireSensitiveRead, serverPort, getEnv, escapeArticleHtml, textFromHtml,
    assertSafeExternalUrl, safeExternalFetch, readerSafeExternalFetch, readLimitedText, readLimitedJson,
    readerParseService, isGoogleNewsArticleUrl, resolveGoogleNewsArticleUrl, resolveSportsLeague, resolveReaderFetchUrl } = deps;
  // BEGIN PRESERVED ARTICLE READER
  const cleanReaderHtml = (html: string, baseUrl?: string) => {
    const $ = cheerio.load(html);
    const imageBase = baseUrl || 'https://invalid.invalid/';
    $("img").each((_, el) => {
      const image = $(el);
      const lazy = ["data-src", "data-original", "data-lazy-src", "data-url"].map(key => publisherImageUrl(image.attr(key), imageBase)).find(Boolean);
      const selected = lazy || publisherSrcset(image.attr("data-srcset") || image.attr("srcset"), imageBase)
        || publisherSrcset(image.closest("picture").find("source").first().attr("srcset"), imageBase);
      if (selected) image.attr("src", selected);
    });
    $("script, style, noscript, iframe, object, embed, link, meta").remove();
    $("*").removeAttr("style").removeAttr("class").removeAttr("dir");
    $("*:not(img)").removeAttr("width").removeAttr("height");
    $("img").each((_, el) => {
      for (const attribute of ['width', 'height']) {
        const value = $(el).attr(attribute) || '';
        if (!/^\d{1,4}$/.test(value) || Number(value) < 1 || Number(value) > 4096) $(el).removeAttr(attribute);
      }
    });
    $("*").each((_, el: any) => {
      const attribs = el.attribs || {};
      Object.keys(attribs).forEach((name) => {
        const lowerName = name.toLowerCase();
        const value = String(attribs[name] || "").trim();
        if (lowerName.startsWith("on") || lowerName === "srcdoc" || lowerName === "formaction") {
          $(el).removeAttr(name);
          return;
        }
        if (["href", "src", "poster", "data-src", "data-original", "data-lazy-src"].includes(lowerName)) {
          if (!value || /^(mailto:|tel:|#)/i.test(value)) return;
          if (/^(javascript|vbscript):/i.test(value)) {
            $(el).removeAttr(name);
            return;
          }
          if (/^data:/i.test(value)) {
            $(el).removeAttr(name);
            return;
          }
          try {
            if (baseUrl) {
              const resolved = new URL(value, baseUrl);
              if (!["http:", "https:"].includes(resolved.protocol)) {
                $(el).removeAttr(name);
                return;
              }
              $(el).attr(name, resolved.toString());
            } else if (!/^(https?:|\/)/i.test(value)) {
              $(el).removeAttr(name);
            }
          } catch {
            $(el).removeAttr(name);
          }
        }
      });
    });
    $("img").each((_, el) => {
      const $img = $(el);
      const dataSrc = $img.attr("data-src") || $img.attr("data-original") || $img.attr("data-lazy-src");
      if (dataSrc && !$img.attr("src")) {
        try {
          const resolved = baseUrl ? new URL(dataSrc, baseUrl).toString() : dataSrc;
          if (/^(https?:|\/)/i.test(resolved)) $img.attr("src", resolved);
        } catch {
          $img.removeAttr("src");
        }
      }
      $img.removeAttr("srcset").removeAttr("sizes");
      $img.addClass("rounded-xl max-w-full h-auto object-contain mx-auto block");
    });
    $("video").each((_, el) => {
      const $video = $(el);
      const dataSrc = $video.attr("data-src") || $video.attr("data-original") || $video.attr("data-lazy-src");
      if (dataSrc && !$video.attr("src")) {
        try {
          const resolved = baseUrl ? new URL(dataSrc, baseUrl).toString() : dataSrc;
          if (/^https?:/i.test(resolved)) $video.attr("src", resolved);
        } catch {
          $video.removeAttr("src");
        }
      }
      $video.attr("controls", "controls");
      $video.attr("preload", "metadata");
      $video.attr("playsinline", "playsinline");
      $video.addClass("rounded-xl max-w-full h-auto object-contain mx-auto block");
    });
    $("figure").addClass("my-6 flex flex-col items-center justify-center w-full");
    $("figcaption").addClass("text-sm text-slate-400 mt-3 text-center italic");
    $("a").addClass("text-cyan-400 hover:text-cyan-300 underline");
    return $("body").html() || "";
  };

  const normalizeReaderText = (value: unknown) =>
    String(value || "")
      .replace(/\u00a0/g, " ")
      .replace(/[ \t]+\n/g, "\n")
      .replace(/[ \t]{2,}/g, " ")
      .replace(/\n{3,}/g, "\n\n")
      .trim();

  const isReaderAppShellText = (value: unknown) => {
    const text = normalizeReaderText(value).slice(0, 6000);
    return /(?:window\.wiz_|AF_initDataCallback|_recordIsAboveFold|c\.aft_counter|data-noaft|DotsSplashUi|Google News\s+https?:\/\/news\.google\.com)/i.test(text);
  };

  const hasMeaningfulArticleText = (value: unknown, minimum = 450) => {
    const text = normalizeReaderText(value).replace(/\s+/g, " ");
    const alphaNumeric = text.replace(/[^\p{L}\p{N}]/gu, "");
    if (text.length < minimum || alphaNumeric.length < Math.max(120, Math.floor(minimum * 0.45))) return false;
    if (isReaderAppShellText(text) || isPublisherChromeText(text)) return false;
    return !/(enable javascript|access denied|are you a human|just a moment|captcha|subscribe to continue|please turn off your ad blocker|register to (?:read|continue)|members only|preview limited|create an account to read|sign in to read|this article is for subscribers)/i.test(text.slice(0, 1600));
  };

  /** The text belongs to this article: not another part of the page, and not the scraps around a subscribers' text. */
  const isStoryText = (value: unknown, about: unknown[], html: string, pageUrl: string) => !isOtherPageText(value, about)
    && !(String(value || '').trim().split(/\s+/).length < 250 && forSubscribers(html, pageUrl, cheerio.load));

  const readerHtmlFromText = (value: string) =>
    normalizeReaderText(value)
      .split(/\n{2,}/)
      .map((block) => block.trim())
      .filter(Boolean)
      .map((block) => `<p>${escapeArticleHtml(block).replace(/\n/g, "<br />")}</p>`)
      .join("");

  const readMetaContent = ($: cheerio.CheerioAPI, selectors: string[]) => {
    for (const selector of selectors) {
      const value = $(selector).first().attr("content") || $(selector).first().text();
      if (value && value.trim()) return value.trim();
    }
    return "";
  };

  const flattenJsonLd = (value: any): any[] => {
    if (!value) return [];
    if (Array.isArray(value)) return value.flatMap(flattenJsonLd);
    if (typeof value !== "object") return [];
    const graph = Array.isArray(value["@graph"]) ? value["@graph"].flatMap(flattenJsonLd) : [];
    return [value, ...graph];
  };

  const jsonLdTypeMatchesArticle = (value: any) => {
    const types = Array.isArray(value) ? value : [value];
    return types.some((type) => /^(NewsArticle|Article|ReportageNewsArticle|AnalysisNewsArticle|BlogPosting|LiveBlogPosting)$/i.test(String(type || "")));
  };

  const normalizeJsonLdAuthor = (author: any): string => {
    if (!author) return "";
    if (typeof author === "string") return author;
    if (Array.isArray(author)) return author.map(normalizeJsonLdAuthor).filter(Boolean).join(", ");
    if (typeof author === "object") return String(author.name || author["@id"] || "").trim();
    return "";
  };

  const articleTextFromJsonLd = (node: Record<string, any>) => {
    const parts = [node.articleBody, node.text, node.description, node.abstract]
      .flatMap((item) => Array.isArray(item) ? item : [item])
      .filter((item) => typeof item === "string" && item.trim().length > 0)
      .map((item) => item.trim());
    return normalizeReaderText(parts.join("\n\n"));
  };

  type ReaderVideoMedia = {
    kind: "direct" | "iframe" | "source";
    url: string;
    embedUrl?: string;
    contentType?: string;
    poster?: string;
    title?: string;
    provider?: string;
    duration?: string;
    width?: number;
    height?: number;
    source: string;
  };

  type ReaderVideoCandidate = {
    url?: string;
    embedUrl?: string;
    contentUrl?: string;
    poster?: string;
    title?: string;
    contentType?: string;
    duration?: string;
    width?: number;
    height?: number;
    source: string;
  };

  const READER_DIRECT_VIDEO_PATTERN = /\.(?:mp4|webm|ogv|ogg|mov|m4v)(?:[?#]|$)/i;
  const READER_STREAM_VIDEO_PATTERN = /\.(?:m3u8|mpd)(?:[?#]|$)/i;
  const READER_VIDEO_HINT_PATTERN = /(?:video|player|embed|brightcove|jwplayer|jwplatform|youtube|youtu\.be|vimeo|dailymotion|bcov)/i;
  // Chart frames are served from "embed" addresses too; they are pictures of numbers, not videos.
  const READER_CHART_HOSTS = /(?:^|\.)(?:flo\.uri\.sh|public\.flourish\.studio|datawrapper\.dwcdn\.net|datawrapper\.de)$/i;
  const READER_VIDEO_EMBED_HOSTS = [
    "youtube.com",
    "youtube-nocookie.com",
    "youtu.be",
    "vimeo.com",
    "player.vimeo.com",
    "dailymotion.com",
    "dai.ly",
    "players.brightcove.net",
    "bcove.video",
    "jwplayer.com",
    "jwplatform.com",
    "cdn.jwplayer.com",
    "content.jwplatform.com",
    "player.jwplatform.com",
    "videodelivery.net",
    "iframe.videodelivery.net",
  ];

  const firstReaderString = (...values: any[]) =>
    values
      .flatMap((value) => Array.isArray(value) ? value : [value])
      .map((value) => {
        if (typeof value === "string") return value;
        if (value && typeof value === "object") return value.url || value.contentUrl || value.embedUrl || value["@id"] || value.href || value.src || "";
        return "";
      })
      .find((value) => String(value || "").trim().length > 0)?.trim() || "";

  const firstReaderNumber = (...values: any[]) => {
    for (const value of values) {
      const parsed = Number(value);
      if (Number.isFinite(parsed) && parsed > 0 && parsed < 10000) return parsed;
    }
    return undefined;
  };

  const normalizeJsonLdTypes = (value: any) =>
    (Array.isArray(value) ? value : [value])
      .map((item) => String(item || "").toLowerCase())
      .filter(Boolean);

  const jsonLdTypeMatchesVideo = (value: any) =>
    normalizeJsonLdTypes(value).some((type) => /(?:^|:)videoobject$/i.test(type) || type === "video");

  const resolveReaderMediaUrl = (rawValue: unknown, baseUrl: string) => {
    const value = String(rawValue || "")
      .replace(/&amp;/g, "&")
      .replace(/\\u0026/g, "&")
      .trim();
    if (!value || /^(data:|javascript:|vbscript:|mailto:|tel:|#)/i.test(value)) return "";
    try {
      const parsed = new URL(value, baseUrl);
      if (!["http:", "https:"].includes(parsed.protocol)) return "";
      return parsed.toString();
    } catch {
      return "";
    }
  };

  const readerVideoProvider = (rawUrl: string) => {
    try {
      const host = new URL(rawUrl).hostname.toLowerCase().replace(/^www\./, "");
      if (host.includes("brightcove") || host === "bcove.video") return "Brightcove";
      if (host.includes("youtube") || host === "youtu.be") return "YouTube";
      if (host.includes("vimeo")) return "Vimeo";
      if (host.includes("dailymotion") || host === "dai.ly") return "Dailymotion";
      if (host.includes("jwplayer") || host.includes("jwplatform")) return "JW Player";
      if (host.includes("videodelivery.net")) return "Cloudflare Stream";
      return host;
    } catch {
      return "";
    }
  };

  const hostMatchesReaderVideoAllowlist = (candidateHost: string, pageHost: string) => {
    const host = candidateHost.toLowerCase().replace(/^www\./, "");
    const sourceHost = pageHost.toLowerCase().replace(/^www\./, "");
    if (host === sourceHost || host.endsWith(`.${sourceHost}`)) return true;
    return READER_VIDEO_EMBED_HOSTS.some((allowedHost) => host === allowedHost || host.endsWith(`.${allowedHost}`));
  };

  const toReaderEmbedUrl = (rawUrl: string) => {
    try {
      const parsed = new URL(rawUrl);
      const host = parsed.hostname.toLowerCase().replace(/^www\./, "");
      if (host === "youtu.be") {
        const videoId = parsed.pathname.split("/").filter(Boolean)[0];
        return videoId ? `https://www.youtube-nocookie.com/embed/${encodeURIComponent(videoId)}` : rawUrl;
      }
      if (host === "youtube.com" || host.endsWith(".youtube.com") || host === "youtube-nocookie.com" || host.endsWith(".youtube-nocookie.com")) {
        const existingEmbed = parsed.pathname.match(/\/embed\/([^/?#]+)/i)?.[1];
        const videoId = existingEmbed || parsed.searchParams.get("v") || parsed.pathname.match(/\/shorts\/([^/?#]+)/i)?.[1];
        if (videoId) return `https://www.youtube-nocookie.com/embed/${encodeURIComponent(videoId)}`;
      }
      if ((host === "vimeo.com" || host.endsWith(".vimeo.com")) && !host.startsWith("player.")) {
        const videoId = parsed.pathname.split("/").filter((part) => /^\d+$/.test(part)).pop();
        if (videoId) return `https://player.vimeo.com/video/${encodeURIComponent(videoId)}`;
      }
      if (host === "dai.ly") {
        const videoId = parsed.pathname.split("/").filter(Boolean)[0];
        return videoId ? `https://www.dailymotion.com/embed/video/${encodeURIComponent(videoId)}` : rawUrl;
      }
      if (host === "dailymotion.com" || host.endsWith(".dailymotion.com")) {
        const videoId = parsed.pathname.match(/\/video\/([^/?#]+)/i)?.[1];
        if (videoId && !parsed.pathname.includes("/embed/")) return `https://www.dailymotion.com/embed/video/${encodeURIComponent(videoId)}`;
      }
      return rawUrl;
    } catch {
      return rawUrl;
    }
  };

  const readerVideoKindForUrl = (rawUrl: string, contentType?: string, source?: string) => {
    const signal = `${rawUrl} ${contentType || ""} ${source || ""}`;
    if (/^video\//i.test(String(contentType || "")) || READER_DIRECT_VIDEO_PATTERN.test(rawUrl)) return "direct" as const;
    if (READER_STREAM_VIDEO_PATTERN.test(rawUrl)) return "source" as const;
    if (READER_VIDEO_HINT_PATTERN.test(signal)) return "iframe" as const;
    return "source" as const;
  };

  const addReaderVideoCandidate = (candidates: ReaderVideoCandidate[], candidate: ReaderVideoCandidate) => {
    const rawUrl = firstReaderString(candidate.embedUrl, candidate.contentUrl, candidate.url);
    if (!rawUrl) return;
    candidates.push(candidate);
  };

  const collectReaderVideoCandidatesFromJson = (
    value: any,
    candidates: ReaderVideoCandidate[],
    inherited: Partial<ReaderVideoCandidate> = {},
    depth = 0,
  ) => {
    if (!value || depth > 8) return;
    if (Array.isArray(value)) {
      value.slice(0, 80).forEach((item) => collectReaderVideoCandidatesFromJson(item, candidates, inherited, depth + 1));
      return;
    }
    if (typeof value !== "object") return;

    if (jsonLdTypeMatchesVideo(value["@type"]) || firstReaderString(value.embedUrl, value.contentUrl, value.videoUrl, value.playerUrl)) {
      const thumbnail = firstReaderString(value.thumbnailUrl, value.thumbnail, value.image, inherited.poster);
      addReaderVideoCandidate(candidates, {
        url: firstReaderString(value.url, value.videoUrl, inherited.url),
        embedUrl: firstReaderString(value.embedUrl, value.playerUrl, value.embedURL),
        contentUrl: firstReaderString(value.contentUrl, value.encoding?.contentUrl, value.encodesCreativeWork?.contentUrl),
        poster: thumbnail,
        title: firstReaderString(value.name, value.headline, inherited.title),
        contentType: firstReaderString(value.encodingFormat, value.encoding?.encodingFormat, value.mimeType, inherited.contentType),
        duration: firstReaderString(value.duration, inherited.duration),
        width: firstReaderNumber(value.width, value.encoding?.width, inherited.width),
        height: firstReaderNumber(value.height, value.encoding?.height, inherited.height),
        source: "json-ld-video",
      });
    }

    ["video", "videos", "associatedMedia", "mainEntity", "hasPart", "encoding", "encodesCreativeWork"].forEach((key) => {
      if (value[key]) {
        collectReaderVideoCandidatesFromJson(value[key], candidates, {
          title: firstReaderString(value.name, value.headline, inherited.title),
          poster: firstReaderString(value.thumbnailUrl, value.image, inherited.poster),
        }, depth + 1);
      }
    });
  };

  const extractReaderVideoMediaFromHtml = async (
    html: string,
    pageUrl: string,
    fallbackTitle?: string,
    fallbackSiteName?: string,
  ): Promise<ReaderVideoMedia[]> => {
    if (!html || !pageUrl) return [];
    const $ = cheerio.load(html);
    const candidates: ReaderVideoCandidate[] = [];
    const poster =
      readMetaContent($, [
        "meta[property='og:image']",
        "meta[name='twitter:image']",
        "meta[name='twitter:image:src']",
        "meta[name='image']",
      ]) || "";
    const title =
      readMetaContent($, [
        "meta[property='og:title']",
        "meta[name='twitter:title']",
        "meta[name='title']",
        "title",
      ]) || fallbackTitle || "";
    const metaContentType =
      readMetaContent($, [
        "meta[property='og:video:type']",
        "meta[name='twitter:player:stream:content_type']",
      ]) || "";

    [
      ["meta[property='og:video:secure_url']", "open-graph-video"],
      ["meta[property='og:video:url']", "open-graph-video"],
      ["meta[property='og:video']", "open-graph-video"],
      ["meta[property='og:video:iframe']", "open-graph-video"],
      ["meta[name='twitter:player']", "twitter-player"],
      ["meta[name='twitter:player:stream']", "twitter-player-stream"],
    ].forEach(([selector, source]) => {
      const value = $(selector).first().attr("content");
      if (!value) return;
      addReaderVideoCandidate(candidates, {
        url: value,
        embedUrl: /player|embed|iframe/i.test(source) ? value : undefined,
        contentType: metaContentType,
        poster,
        title,
        width: firstReaderNumber(readMetaContent($, ["meta[property='og:video:width']", "meta[name='twitter:player:width']"])),
        height: firstReaderNumber(readMetaContent($, ["meta[property='og:video:height']", "meta[name='twitter:player:height']"])),
        source,
      });
    });

    $("script[type='application/ld+json']").each((_, el) => {
      const raw = $(el).contents().text();
      if (!raw.trim() || raw.length > 500_000) return;
      try {
        flattenJsonLd(JSON.parse(raw)).forEach((node) => collectReaderVideoCandidatesFromJson(node, candidates, { title, poster }));
      } catch {
        // Malformed JSON-LD is common on publisher pages; video extraction should remain best-effort.
      }
    });

    $("video").slice(0, 12).each((_, el) => {
      const $video = $(el);
      const sourceEl = $video.find("source[src]").first();
      addReaderVideoCandidate(candidates, {
        url: $video.attr("src") || sourceEl.attr("src"),
        contentType: $video.attr("type") || sourceEl.attr("type") || "video",
        poster: $video.attr("poster") || poster,
        title,
        source: "html-video",
      });
    });

    $("iframe[src]").slice(0, 24).each((_, el) => {
      const src = $(el).attr("src") || "";
      if (!READER_VIDEO_HINT_PATTERN.test(src)) return;
      addReaderVideoCandidate(candidates, {
        url: src,
        embedUrl: src,
        poster,
        title,
        width: firstReaderNumber($(el).attr("width")),
        height: firstReaderNumber($(el).attr("height")),
        source: "html-iframe-player",
      });
    });

    const pageHost = new URL(pageUrl).hostname;
    const videos: ReaderVideoMedia[] = [];
    const seen = new Set<string>();
    for (const candidate of candidates.slice(0, 32)) {
      const resolvedUrl = resolveReaderMediaUrl(firstReaderString(candidate.embedUrl, candidate.contentUrl, candidate.url), pageUrl);
      if (!resolvedUrl || READER_CHART_HOSTS.test(new URL(resolvedUrl).hostname)) continue;

      const kind = readerVideoKindForUrl(resolvedUrl, candidate.contentType, candidate.source);
      const embedUrl = kind === "iframe" ? resolveReaderMediaUrl(toReaderEmbedUrl(firstReaderString(candidate.embedUrl, resolvedUrl)), pageUrl) : "";
      const playbackUrl = kind === "iframe" ? embedUrl : resolvedUrl;
      if (!playbackUrl) continue;

      let safePlaybackUrl = "";
      try {
        safePlaybackUrl = await assertSafeExternalUrl(playbackUrl);
      } catch {
        continue;
      }

      let finalKind: ReaderVideoMedia["kind"] = kind;
      if (finalKind === "iframe") {
        const host = new URL(safePlaybackUrl).hostname;
        if (!hostMatchesReaderVideoAllowlist(host, pageHost)) finalKind = "source";
      }

      const safeResolvedUrl = await assertSafeExternalUrl(resolvedUrl).catch(() => "");
      const safePoster = candidate.poster
        ? await assertSafeExternalUrl(resolveReaderMediaUrl(candidate.poster, pageUrl)).catch(() => "")
        : "";
      const key = `${finalKind}:${finalKind === "iframe" ? safePlaybackUrl : safeResolvedUrl || safePlaybackUrl}`;
      if (seen.has(key)) continue;
      seen.add(key);

      videos.push({
        kind: finalKind,
        url: safeResolvedUrl || safePlaybackUrl,
        embedUrl: finalKind === "iframe" ? safePlaybackUrl : undefined,
        contentType: candidate.contentType,
        poster: safePoster || undefined,
        title: candidate.title || title || fallbackTitle,
        provider: readerVideoProvider(safePlaybackUrl || safeResolvedUrl) || fallbackSiteName,
        duration: candidate.duration,
        width: candidate.width,
        height: candidate.height,
        source: candidate.source,
      });
      if (videos.length >= 6) break;
    }

    return videos;
  };

  const attachReaderVideoMedia = (payload: Record<string, any>, videos?: ReaderVideoMedia[]) => {
    if (!videos?.length) return payload;
    return {
      ...payload,
      media: {
        ...(payload.media || {}),
        videos,
      },
    };
  };

  const extractStructuredArticleFromHtml = (
    html: string,
    pageUrl: string,
    fallbackTitle?: string,
    fallbackContent?: string,
    source?: string,
  ) => {
    let $: cheerio.CheerioAPI;
    try {
      $ = cheerio.load(html);
      prunePublisherHtml($, pageUrl);
    } catch (error) {
      console.warn('Reader HTML parse failed:', error instanceof Error ? error.message : error);
      return null;
    }
    const hostname = (() => {
      try {
        return new URL(pageUrl).hostname.replace(/^www\./, "");
      } catch {
        return "External Source";
      }
    })();
    const title =
      readMetaContent($, [
        "meta[property='og:title']",
        "meta[name='twitter:title']",
        "meta[name='title']",
        "h1",
        "title",
      ]) || fallbackTitle || "Article";
    const siteName =
      readMetaContent($, ["meta[property='og:site_name']", "meta[name='application-name']"]) ||
      source ||
      hostname;
    const byline =
      readMetaContent($, [
        "meta[name='author']",
        "meta[property='article:author']",
        "[rel='author']",
        ".byline",
        ".author",
        "[class*='byline']",
        "[class*='author']",
      ]) ||
      siteName;

    let best: { text: string; html: string; method: string; byline?: string; title?: string; siteName?: string } | null = null;
    const consider = (text: string, htmlContent: string, method: string, metadata: Record<string, string> = {}) => {
      const normalized = normalizeReaderText(text);
      if (!hasMeaningfulArticleText(normalized)) return;
      if (!best || normalized.length > best.text.length) {
        best = {
          text: normalized,
          html: htmlContent || readerHtmlFromText(normalized),
          method,
          byline: metadata.byline,
          title: metadata.title,
          siteName: metadata.siteName,
        };
      }
    };

    const publisherBody = publisherArticleBodySelector(pageUrl);
    let publisherHero = '';
    let publisherMetadata: Record<string, string> = {};
    $("script[type='application/ld+json']").each((_, el) => {
      const raw = $(el).contents().text();
      if (!raw.trim()) return;
      try {
        const nodes = flattenJsonLd(JSON.parse(raw));
        nodes
          .filter((node) => jsonLdTypeMatchesArticle(node?.["@type"]))
          .filter((node) => primaryPublicArticleMetadata(node, { url: pageUrl, canonicalUrl: $("link[rel='canonical']").attr('href'), headline: $("h1").first().text() || title }))
          .forEach((node) => {
            const text = articleTextFromJsonLd(node);
            const images = (Array.isArray(node.image) ? node.image : [node.image]).slice(0, 8)
              .map((image: any) => publisherImageUrl(typeof image === 'string' ? image : image?.url || image?.contentUrl, pageUrl))
              .filter(Boolean);
            if (publisherBody && !publisherHero) {
              publisherHero = images[0] || '';
              publisherMetadata = { byline: normalizeJsonLdAuthor(node.author) || byline, title: String(node.headline || node.name || title), siteName: String(node.publisher?.name || siteName) };
            }
            const media = [...new Set(images)].map(image => `<figure><img src="${escapeArticleHtml(image)}" alt="" /></figure>`).join('');
            consider(text, media + readerHtmlFromText(text), "json-ld-article-body", {
              byline: normalizeJsonLdAuthor(node.author) || byline,
              title: String(node.headline || node.name || title),
              siteName: String(node.publisher?.name || siteName),
            });
          });
      } catch {
        // Ignore malformed publisher JSON-LD and continue with DOM extraction.
      }
    });

    (publisherBody && $(publisherBody).length ? [publisherBody] : [
      "article",
      "main article",
      "main",
      "[itemprop='articleBody']",
      "[property='articleBody']",
      ".article-body",
      ".articleBody",
      ".ArticleBody-articleBody",
      ".caas-body",
      ".story-body",
      ".storyBody",
      ".entry-content",
      ".post-content",
      ".article-content",
      ".article__content",
      ".content__article-body",
      ".news-article",
      "[class*='article-body']",
      "[class*='story-body']",
      "[class*='post-content']",
      "[class*='entry-content']",
    ]).forEach((selector) => {
      $(selector).each((_, el) => {
        const $candidate = $(el).clone();
        $candidate.find("script, style, noscript, iframe, object, embed, header, footer, nav, aside, form, button, input, textarea, select, [role='contentinfo']").remove();
        const paragraphTexts = $candidate
          .find("p, li")
          .map((__, child) => $(child).text().replace(/\s+/g, " ").trim())
          .get()
          .filter((text) => text.length > 35);
        const text = paragraphTexts.length >= 2
          ? paragraphTexts.join("\n\n")
          : $candidate.text().replace(/\s+/g, " ").trim();
        const bodyHtml = $candidate.find('p,h2,h3,ul,ol,figure,img').length
          ? $candidate.html() || readerHtmlFromText(text) : readerHtmlFromText(text);
        const hasHero = publisherHero && $candidate.find('img').toArray().some(image => publisherImageUrl($(image).attr('src') || $(image).attr('data-src'), pageUrl) === publisherHero);
        const heroHtml = publisherBody && publisherHero && !hasHero ? `<figure><img src="${escapeArticleHtml(publisherHero)}" alt="" /></figure>` : '';
        const htmlContent = cleanReaderHtml(heroHtml + bodyHtml, pageUrl);
        consider(text, htmlContent, "structured-selector-article", publisherBody ? publisherMetadata : {});
      });
    });

    if (!best) return null;
    return {
      title: best.title || title,
      content: truncateForReaderPayload(best.text, 500_000, "STRUCTURED ARTICLE TEXT"),
      htmlContent: best.html,
      excerpt: best.text.slice(0, 320),
      byline: best.byline || byline,
      siteName: best.siteName || siteName,
      length: best.text.length,
      extractionMethod: best.method,
    };
  };

  const findAmpUrlFromHtml = (html: string, baseUrl: string) => {
    const $ = cheerio.load(html);
    const href = $("link[rel='amphtml']").first().attr("href");
    if (!href) return "";
    try {
      return new URL(href, baseUrl).toString();
    } catch {
      return "";
    }
  };

  const fetchAmpStructuredArticle = async ({
    html,
    pageUrl,
    fallbackTitle,
    fallbackContent,
    source,
  }: {
    html: string;
    pageUrl: string;
    fallbackTitle?: string;
    fallbackContent?: string;
    source?: string;
  }) => {
    const ampUrl = findAmpUrlFromHtml(html, pageUrl);
    if (!ampUrl || ampUrl === pageUrl) return null;
    const safeAmpUrl = await assertSafeExternalUrl(ampUrl);
    const { response, finalUrl } = await safeExternalFetch(safeAmpUrl, {
      signal: currentReaderSignal(),
      headers: {
        "User-Agent": "GodsEyeSecureReader/1.0 (+local amp reader)",
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "en-US,en;q=0.8",
      },
    }, { timeoutMs: 8500, maxRedirects: 3, priority: 'foreground' });
    if (!response.ok) return null;
    const ampHtml = await readLimitedText(response, 1_200_000);
    const structured = extractStructuredArticleFromHtml(ampHtml, finalUrl, fallbackTitle, fallbackContent, source);
    return structured
      ? {
        ...structured,
        sourceUrl: finalUrl,
        extractionMethod: `amp-${structured.extractionMethod}`,
      }
      : null;
  };

  const buildSourceFrameDocument = ({
    title,
    url,
    source,
    bodyHtml,
    note,
  }: {
    title?: string;
    url: string;
    source?: string;
    bodyHtml: string;
    note?: string;
  }) => {
    const safeTitle = escapeArticleHtml(title || "Article Source Snapshot");
    const safeUrl = escapeArticleHtml(url);
    // Records from Unified Memory pass the stored publisher slug (help-net-security, wtov); show the name.
    const sourceLabel = /^[a-z0-9]+(-[a-z0-9]+)+$/.test(String(source || "")) ? String(source).split("-").map(word => word[0].toUpperCase() + word.slice(1)).join(" ") : /^[wk][a-z]{2,3}$/.test(String(source || "")) ? String(source).toUpperCase() : source;
    const safeSource = escapeArticleHtml(sourceLabel || "External Source");
    const safeNote = note ? escapeArticleHtml(note) : "";

    return `<!doctype html>
      <html>
        <head>
          <meta charset="utf-8" />
          <meta name="viewport" content="width=device-width, initial-scale=1" />
          <meta name="referrer" content="no-referrer" />
          <style>
            :root { color-scheme: dark; background: #07121e; }
            * { box-sizing: border-box; }
            body {
              margin: 0;
              background: #07121e;
              color: #d5e0eb;
              font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
              line-height: 1.68;
              overflow-wrap: anywhere;
            }
            .secure-frame-shell {
              max-width: 740px;
              margin: 0 auto;
              padding: 24px clamp(18px, 4vw, 32px) 36px;
            }
            .secure-frame-eyebrow {
              display: flex;
              flex-wrap: wrap;
              gap: 8px;
              align-items: center;
              color: #95c4da;
              font-size: 11px;
              font-weight: 650;
              text-transform: uppercase;
              letter-spacing: 0.1em;
            }
            h1 {
              margin: 12px 0 12px;
              color: #eef3f8;
              font-size: clamp(22px, 4.5vw, 30px);
              line-height: 1.2;
              letter-spacing: -0.025em;
            }
            .secure-frame-url {
              margin: 0 0 22px;
              color: #8ca1b5;
              font-size: 12px;
            }
            .secure-frame-note {
              margin: 0 0 22px;
              padding: 12px 14px;
              border-left: 2px solid #4a7989;
              border-radius: 0 8px 8px 0;
              background: #0c1d2b;
              color: #a6bbcd;
              font-size: 13px;
            }
            article {
              color: #d5e0eb;
              font-size: 16px;
            }
            article p {
              margin: 0 0 1.05em;
            }
            article h2,
            article h3 {
              color: #eef3f8;
              line-height: 1.2;
              margin: 1.4em 0 0.55em;
            }
            a { color: #95c4da; text-decoration: underline; text-underline-offset: 3px; }
            a:hover { text-decoration: underline; }
            img,
            video {
              max-width: 100%;
              height: auto;
              border-radius: 12px;
            }
            figure {
              margin: 26px 0;
            }
            figcaption {
              margin-top: 8px;
              color: #8ca1b5;
              font-size: 13px;
              text-align: center;
            }
            table {
              max-width: 100%;
              border-collapse: collapse;
            }
            pre,
            code {
              white-space: pre-wrap;
            }
          </style>
        </head>
        <body>
          <main class="secure-frame-shell">
            <div class="secure-frame-eyebrow">
              <span>${safeSource}</span>
              <span>Secure Source Snapshot</span>
            </div>
            <h1>${safeTitle}</h1>
            ${safeUrl ? `<p class="secure-frame-url"><a href="${safeUrl}" target="_blank" rel="noopener noreferrer">${escapeArticleHtml((() => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return source || 'Publisher'; } })())} ↗</a></p>` : ""}
            ${safeNote ? `<div class="secure-frame-note">${safeNote}</div>` : ""}
            <article>${bodyHtml}</article>
          </main>
        </body>
      </html>`;
  };

  const truncateForReaderPayload = (value: string, maxLength: number, label: string) =>
    value.length > maxLength
      ? `${value.slice(0, maxLength)}\n\n[${label} TRUNCATED FOR LOCAL READER PAYLOAD]`
      : value;

  const decorateReaderPayload = (
    payload: Record<string, any>,
    options: {
      preferredView: "parsed" | "iframe";
      sourceType?: string;
      iframeAvailable?: boolean;
      parsedAvailable?: boolean;
      diagnostics?: Record<string, any>;
    },
  ) => {
    const text = String(payload.content || payload.text || payload.excerpt || "").trim();
    const html = String(payload.htmlContent || payload.html || "").trim();
    const extractionMethod = payload.extractionMethod || options.diagnostics?.extractionMethod || "unknown";
    const videos = Array.isArray(payload.media?.videos) ? payload.media.videos : [];

    return {
      ...payload,
      preferredView: options.preferredView,
      parsedAvailable: options.parsedAvailable ?? Boolean(text || html),
      iframeAvailable: options.iframeAvailable ?? Boolean(payload.html),
      extractionMethod,
      diagnostics: {
        generatedAt: new Date().toISOString(),
        extractionMethod,
        status: payload.status ?? null,
        length: payload.length ?? text.length,
        videoCount: videos.length,
        videoKinds: Array.from(new Set(videos.map((video: ReaderVideoMedia) => video.kind))).slice(0, 6),
        videoSources: videos.map((video: ReaderVideoMedia) => video.source).slice(0, 6),
        ...options.diagnostics,
      },
      sourceType: options.sourceType || payload.sourceType || "article",
    };
  };

  const extractJinaReaderArticle = async ({
    url,
    fallbackTitle,
    fallbackContent,
    source,
  }: {
    url: string;
    fallbackTitle?: string;
    fallbackContent?: string;
    source?: string;
  }) => {
    const jinaApiKey = getEnv("JINA_API_KEY");
    if (!jinaApiKey) return null;

    const inputUrl = await assertSafeExternalUrl(url);
    const safeUrl = isGoogleNewsArticleUrl(inputUrl)
      ? await resolveGoogleNewsArticleUrl(inputUrl).catch(() => inputUrl)
      : inputUrl;
    const jinaUrl = `https://r.jina.ai/${safeUrl}`;
    const jinaHeaders: Record<string, string> = {
      Accept: "text/plain,application/json;q=0.8,*/*;q=0.5",
      "User-Agent": "GodsEyeSecureReader/1.0 (+local reader rescue)",
      Authorization: `Bearer ${jinaApiKey}`,
    };
    const { response } = await readerSafeExternalFetch(jinaUrl, {
      headers: jinaHeaders,
    }, { timeoutMs: 10_000, maxRedirects: 2 });
    if (!response.ok) return null;

    const raw = await readLimitedText(response, 1_000_000);
    if (
      raw.length < 500 ||
      /SecurityCompromiseError|CAPTCHA|Target URL returned error (?:403|404)|blocked until/i.test(raw.slice(0, 1200))
    ) {
      return null;
    }

    const title = raw.match(/^Title:\s*(.+)$/m)?.[1]?.trim() || fallbackTitle || "Article";
    const sourceUrl = raw.match(/^URL Source:\s*(.+)$/m)?.[1]?.trim() || safeUrl;
    const markdownStart = raw.indexOf("Markdown Content:");
    const markdown = (markdownStart >= 0 ? raw.slice(markdownStart + "Markdown Content:".length) : raw)
      .replace(/!\[[^\]]*]\([^)]+\)/g, "")
      .replace(/\[(.*?)\]\((https?:\/\/[^)]+)\)/g, "$1 ($2)")
      .replace(/^\s*[-*]\s+/gm, "- ")
      .trim();
    const content = markdown
      .replace(/^#{1,6}\s+/gm, "")
      .replace(/\n{3,}/g, "\n\n")
      .trim();

    if (!hasMeaningfulArticleText(content, 450)) return null;

    const htmlContent = content
      .split(/\n{2,}/)
      .map((block) => {
        const trimmed = block.trim();
        if (!trimmed) return "";
        if (/^[-*]\s+/m.test(trimmed)) {
          const items = trimmed
            .split(/\n/)
            .map((line) => line.replace(/^[-*]\s+/, "").trim())
            .filter(Boolean)
            .map((line) => `<li>${escapeArticleHtml(line)}</li>`)
            .join("");
          return items ? `<ul>${items}</ul>` : "";
        }
        return `<p>${escapeArticleHtml(trimmed).replace(/\n/g, "<br />")}</p>`;
      })
      .filter(Boolean)
      .join("\n");

    return {
      title,
      content: truncateForReaderPayload(content, 500_000, "JINA READER TEXT"),
      htmlContent,
      excerpt: content.slice(0, 320),
      byline: source || "Reader Rescue",
      siteName: source || "Reader Rescue",
      length: content.length,
      sourceUrl,
      extractionMethod: "jina-reader-rescue",
    };
  };

  const buildSourceFrameFallback = ({
    title,
    content,
    source,
    reason,
    url,
  }: {
    title?: string;
    content?: string;
    source?: string;
    reason: string;
    url?: string;
  }) => {
    const previewContent = content && !isReaderAppShellText(content) && !isPublisherChromeText(content)
      ? content : "The publisher's article text is unavailable in this snapshot. Open Source to continue reading.";
    return buildSourceFrameDocument({
      title: title || 'Article Source Preview', url: url || '', source,
      note: reason, bodyHtml: readerHtmlFromText(previewContent),
    });
  };

  const sanitizeSourceFrameHtml = (html: string, baseUrl: string) => {
    const $ = cheerio.load(html);
    prunePublisherHtml($, baseUrl);

    $("script, style, noscript, iframe, object, embed, header, footer, nav, aside, [role='navigation'], [role='contentinfo'], .Footer-container").remove();
    // Keep an explicit story scope rather than turning menus into source text.
    const primary = $('article,[itemprop="articleBody"],.ArticleBody-articleBody,.caas-body,.article-body,.story-body').first().clone();
    $('body').empty().append(primary);
    $("meta[http-equiv]").each((_, el) => {
      const value = String($(el).attr("http-equiv") || "").toLowerCase();
      if (["content-security-policy", "refresh", "x-frame-options"].includes(value)) {
        $(el).remove();
      }
    });
    $("link").each((_, el) => {
      const rel = String($(el).attr("rel") || "").toLowerCase();
      if (/(stylesheet|preload|prefetch|modulepreload|dns-prefetch|preconnect)/.test(rel)) {
        $(el).remove();
      }
    });
    $("form").each((_, el) => {
      const $form = $(el);
      $form.replaceWith(`<div>${$form.html() || ""}</div>`);
    });
    // Snapshots are read-only. Strip interactive controls so a hostile
    // publisher page cannot render fake login/payment UI inside the reader.
    $("input, button, select, textarea, option, optgroup, datalist, output, fieldset, legend, dialog").remove();
    $("[contenteditable]").removeAttr("contenteditable");

    $("*").each((_, el: any) => {
      const attribs = el.attribs || {};
      Object.keys(attribs).forEach((name) => {
        const lowerName = name.toLowerCase();
        const value = String(attribs[name] || "").trim();
        if (
          lowerName.startsWith("on") ||
          lowerName === "srcdoc" ||
          lowerName === "style" ||
          lowerName === "class" ||
          lowerName === "inert"
        ) {
          $(el).removeAttr(name);
          return;
        }

        if (["href", "src", "poster", "data-src", "data-original", "data-lazy-src"].includes(lowerName)) {
          if (!value || /^(data:|mailto:|tel:|#)/i.test(value)) return;
          if (/^javascript:/i.test(value)) {
            $(el).removeAttr(name);
            return;
          }
          try {
            $(el).attr(name, new URL(value, baseUrl).toString());
          } catch {
            $(el).removeAttr(name);
          }
        }
      });
    });

    $("head").append(`
      <style>
        :root { color-scheme: dark; }
        body {
          margin: 0 !important;
          min-height: 100vh;
          background: #07121e !important;
          color: #d5e0eb !important;
          font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif !important;
          line-height: 1.6 !important;
          overflow-wrap: anywhere !important;
          padding: 24px !important;
          max-width: 740px;
          margin-inline: auto !important;
        }
        img, video { max-width: 100% !important; height: auto !important; }
        table { max-width: 100% !important; border-collapse: collapse !important; }
        a { color: #95c4da !important; }
        pre, code { white-space: pre-wrap !important; }
        [style*="position:fixed"], [style*="position: fixed"] { position: static !important; }
      </style>
    `);

    return $.html();
  };

  const buildFallbackArticle = ({
    fallbackTitle,
    fallbackContent,
    source,
    reason,
  }: {
    fallbackTitle?: string;
    fallbackContent?: string;
    source?: string;
    reason?: string;
  }) => {
    const content = isReaderAppShellText(fallbackContent) ? "" : String(fallbackContent || "").trim();
    const message = content || "The full article text could not be extracted by the secure reader. Use the original source link for the publisher page.";
    const reasonBlock = reason
      ? `<div class="reader-preview-note"><strong>Publisher preview</strong><span>${escapeArticleHtml(reason)}</span></div>`
      : "";

    return {
      title: fallbackTitle || "Article Content Preview",
      content: message,
      htmlContent: `${reasonBlock}<p>${escapeArticleHtml(message).replace(/\n{2,}/g, "</p><p>").replace(/\n/g, "<br />")}</p>`,
      excerpt: content.slice(0, 320),
      byline: "",
      siteName: source || "External Source",
      length: message.length,
      extractionMethod: "fallback",
    };
  };

  const publicPreview = (html: string, pageUrl: string, title: unknown, fallback: unknown, origin: unknown) => {
    const feed = typeof fallback === 'string' ? fallback.trim() : '';
    const description = publisherDescription(html, pageUrl, title, cheerio.load);
    if (origin !== 'unified-memory' && description.length > feed.length && !isPublisherChromeText(description) && !isOtherPageText(description, [title])) {
      return { text: description, origin: 'publisher-description' };
    }
    return { text: feed, origin: origin === 'unified-memory' ? 'unified-memory' : 'feed' };
  };

  const isEspnUrl = (rawUrl: string) => {
    try {
      const host = new URL(rawUrl).hostname.toLowerCase();
      return host === "espn.com" || host.endsWith(".espn.com");
    } catch {
      return false;
    }
  };

  const getEspnStoryId = (rawUrl: string) => {
    try {
      const parsed = new URL(rawUrl);
      if (!isEspnUrl(rawUrl)) return "";
      return (
        parsed.pathname.match(/\/id\/(\d+)/)?.[1] ||
        parsed.searchParams.get("storyId") ||
        parsed.searchParams.get("id") ||
        ""
      );
    } catch {
      return "";
    }
  };

  const getEspnGameId = (rawUrl: string) => {
    try {
      if (!isEspnUrl(rawUrl)) return "";
      const parsed = new URL(rawUrl);
      return (
        parsed.searchParams.get("gameId") ||
        parsed.searchParams.get("event") ||
        parsed.pathname.match(/(?:gameId|event)\/(\d+)/i)?.[1] ||
        ""
      );
    } catch {
      return "";
    }
  };

  const getEspnSummarySportPaths = (rawUrl: string, hints: Array<string | undefined> = []) => {
    try {
      const path = new URL(rawUrl).pathname.toLowerCase();
      const firstSegment = path.split("/").filter(Boolean)[0] || "";
      const pathMap: Record<string, string> = {
        nfl: "football/nfl",
        nba: "basketball/nba",
        wnba: "basketball/wnba",
        mlb: "baseball/mlb",
        nhl: "hockey/nhl",
        "college-football": "football/college-football",
        "mens-college-basketball": "basketball/mens-college-basketball",
        "womens-college-basketball": "basketball/womens-college-basketball",
        soccer: "soccer/eng.1",
      };
      const candidates = new Set<string>();
      hints.forEach((hint) => {
        const league = resolveSportsLeague(String(hint || ""));
        if (league?.endpoint) candidates.add(league.endpoint);
      });
      if (pathMap[firstSegment]) candidates.add(pathMap[firstSegment]);
      if (firstSegment === "soccer") {
        ["soccer/eng.1", "soccer/esp.1", "soccer/usa.1", "soccer/uefa.champions", "soccer/ita.1", "soccer/ger.1", "soccer/fra.1"].forEach((endpoint) => candidates.add(endpoint));
      }
      return Array.from(candidates);
    } catch {
      return [];
    }
  };

  const buildEspnGameContext = (payload: any) => {
    const competition = payload?.header?.competitions?.[0];
    const competitors = Array.isArray(competition?.competitors) ? competition.competitors : [];
    const scoreLine = competitors
      .map((competitor: any) => {
        const team = competitor?.team?.displayName || competitor?.team?.shortDisplayName || competitor?.team?.name;
        const score = competitor?.score;
        return team ? `${team}${score !== undefined ? ` ${score}` : ""}` : "";
      })
      .filter(Boolean)
      .join(" | ");
    const status = competition?.status?.type?.detail || competition?.status?.type?.description || payload?.header?.season?.displayName;
    return [scoreLine, status].filter(Boolean).join("\n\n");
  };

  const fetchEspnRecapArticle = async (
    rawUrl: string,
    fallbackTitle?: string,
    fallbackContent?: string,
    options: { leagueId?: string; category?: string } = {},
  ) => {
    const gameId = getEspnGameId(rawUrl);
    const sportPaths = getEspnSummarySportPaths(rawUrl, [options.leagueId, options.category]);
    if (!gameId || !sportPaths.length) return null;

    let payload: any = null;
    for (const sportPath of sportPaths.slice(0, 8)) {
      const response = await fetch(`https://site.api.espn.com/apis/site/v2/sports/${sportPath}/summary?event=${encodeURIComponent(gameId)}`, {
        signal: currentReaderSignal() || AbortSignal.timeout(8000),
        headers: {
          Accept: "application/json",
          "User-Agent": "GodsEyeSportsReader/1.0 (+local secure reader)",
        },
      }).catch(() => null);
      if (!response?.ok) continue;
      const nextPayload: any = await response.json().catch(() => null);
      if (nextPayload?.article || nextPayload?.header || nextPayload?.news) {
        payload = nextPayload;
        break;
      }
    }
    if (!payload) return null;

    const article = payload?.article || payload?.news?.articles?.[0] || payload?.news?.[0] || null;
    const headline = article?.headline || article?.title || payload?.header?.name || fallbackTitle || "ESPN Game Recap";
    const description = String(article?.description || article?.summary || fallbackContent || "").trim();
    const storyHtml = String(article?.story || article?.content || "").trim();
    const gameContext = buildEspnGameContext(payload);
    const bodyBlocks = [
      gameContext ? `<p><strong>Game context:</strong> ${escapeArticleHtml(gameContext).replace(/\n{2,}/g, "</p><p>")}</p>` : "",
      storyHtml ? cleanReaderHtml(storyHtml, rawUrl) : "",
      description ? `<p>${escapeArticleHtml(description)}</p>` : "",
    ].filter(Boolean);
    if (!bodyBlocks.length) return null;

    const htmlContent = bodyBlocks.join("\n");
    const content = textFromHtml(htmlContent);
    const byline = article?.source || article?.byline || "ESPN";

    return {
      title: headline,
      content,
      htmlContent,
      excerpt: description || content.slice(0, 320),
      byline,
      siteName: "ESPN",
      length: content.length,
      extractionMethod: "espn-summary-api",
    };
  };

  const fetchEspnStructuredArticle = async (
    rawUrl: string,
    fallbackTitle?: string,
    fallbackContent?: string,
    options: { leagueId?: string; category?: string; apiUrl?: string } = {},
  ) => {
    const apiUrl = String(options.apiUrl || "").trim();
    if (apiUrl) {
      try {
        const safeApiUrl = await assertSafeExternalUrl(apiUrl);
        if (isEspnUrl(safeApiUrl) || new URL(safeApiUrl).hostname.endsWith(".espn.com")) {
          const { response } = await safeExternalFetch(safeApiUrl, {
            headers: {
              Accept: "application/json",
              "User-Agent": "GodsEyeSportsReader/1.0 (+local secure reader)",
            },
          }, { timeoutMs: 7000, maxRedirects: 3, priority: 'foreground' });
          if (response.ok) {
            const payload: any = await readLimitedJson(response, 1_000_000).catch(() => null);
            const item = payload?.headlines?.[0] || payload?.articles?.[0] || payload;
            const storyHtml = String(item?.story || item?.content || "").trim();
            const description = String(item?.description || item?.summary || fallbackContent || "").trim();
            if (storyHtml || description) {
              const cleanHtml = storyHtml
                ? cleanReaderHtml(storyHtml, rawUrl)
                : `<p>${escapeArticleHtml(description)}</p>`;
              const content = storyHtml ? textFromHtml(cleanHtml) : description;
              const source = item?.source || item?.byline || "ESPN";
              return {
                title: item?.headline || item?.title || fallbackTitle || "ESPN Article",
                content: content || description,
                htmlContent: cleanHtml,
                excerpt: description || content.slice(0, 320),
                byline: source,
                siteName: "ESPN",
                length: (content || description).length,
                extractionMethod: "espn-api-url",
              };
            }
          }
        }
      } catch (error) {
        console.warn(`ESPN apiUrl article lookup failed for ${apiUrl}:`, error instanceof Error ? error.message : error);
      }
    }

    const storyId = getEspnStoryId(rawUrl);
    if (!storyId) return fetchEspnRecapArticle(rawUrl, fallbackTitle, fallbackContent, options);

    const response = await fetch(`https://content.core.api.espn.com/v1/sports/news/${encodeURIComponent(storyId)}`, {
      signal: currentReaderSignal() || AbortSignal.timeout(8000),
      headers: {
        Accept: "application/json",
        "User-Agent": "GodsEyeSportsReader/1.0 (+local secure reader)",
      },
    });
    if (!response.ok) return null;

    const payload: any = await response.json();
    const item = payload?.headlines?.[0] || payload?.articles?.[0] || payload;
    const storyHtml = String(item?.story || "").trim();
    const description = String(item?.description || fallbackContent || "").trim();
    if (!storyHtml && !description) return null;

    const cleanHtml = storyHtml
      ? cleanReaderHtml(storyHtml, rawUrl)
      : `<p>${escapeArticleHtml(description)}</p>`;
    const content = storyHtml ? textFromHtml(cleanHtml) : description;
    const source = item?.source || item?.byline || "ESPN";

    return {
      title: item?.headline || item?.title || fallbackTitle || "ESPN Article",
      content: content || description,
      htmlContent: cleanHtml,
      excerpt: description || content.slice(0, 320),
      byline: source,
      siteName: "ESPN",
      length: (content || description).length,
      extractionMethod: "espn-structured-api",
    };
  };

  const buildStructuredSourceFrameSnapshot = ({
    parsedArticle,
    url,
    source,
  }: {
    parsedArticle: any;
    url: string;
    source?: string;
  }) => {
    const bodyHtml =
      parsedArticle.htmlContent ||
      `<p>${escapeArticleHtml(parsedArticle.content || parsedArticle.excerpt || "Sports article preview unavailable.")}</p>`;
    return {
      title: parsedArticle.title || "Sports Source Snapshot",
      url,
      html: buildSourceFrameDocument({
        title: parsedArticle.title,
        url,
        source: parsedArticle.siteName || source || "Sports Source",
        bodyHtml,
      }),
      text: parsedArticle.content || textFromHtml(bodyHtml),
      byline: parsedArticle.byline || source || "Sports Source",
      siteName: parsedArticle.siteName || source || "Sports Source",
      status: 200,
      fetchedAt: new Date().toISOString(),
      extractionMethod: `${parsedArticle.extractionMethod || "structured-sports"}-source-frame`,
    };
  };

  const fetchSportsStructuredSourceFrame = async ({
    url,
    fallbackTitle,
    fallbackContent,
    source,
    sourceType,
    leagueId,
    category,
    apiUrl,
  }: {
    url: string;
    fallbackTitle?: string;
    fallbackContent?: string;
    source?: string;
    sourceType?: string;
    leagueId?: string;
    category?: string;
    apiUrl?: string;
  }) => {
    const isSportsReader = String(sourceType || "").toLowerCase() === "sports";
    const sourceName = String(source || "").toLowerCase();
    if (!isSportsReader && !isEspnUrl(url) && !sourceName.includes("espn")) return null;
    const parsedArticle = await fetchEspnStructuredArticle(url, fallbackTitle, fallbackContent, { leagueId, category, apiUrl });
    if (!parsedArticle) return null;
    return buildStructuredSourceFrameSnapshot({ parsedArticle, url, source });
  };

  // Reader routes fetch arbitrary external URLs on behalf of the caller;
  // restrict them like other sensitive integrations so a public deployment
  // is not an open egress relay (SSRF surface).
  registerReaderBundleRoute(app, {
    guards: [readerApiLimiter, requireSensitiveRead], origin: `http://127.0.0.1:${serverPort}`,
    headers: () => internalReaderHeaders({ GODS_EYE_DESKTOP_TOKEN: process.env.GODS_EYE_DESKTOP_TOKEN, GODS_EYE_ADMIN_TOKEN: getEnv('GODS_EYE_ADMIN_TOKEN') }),
    frame: buildStructuredSourceFrameSnapshot, decorate: decorateReaderPayload,
  });

  const nprTextFrame = async (articleUrl: string, fallbackTitle: string, source: string) => {
    const textUrl = nprTextUrlForArticle(articleUrl);
    if (!textUrl) return null;
    try {
      const fetched = await readerSafeExternalFetch(textUrl, {
        headers: { Accept: "text/html", "User-Agent": "GodsEyeReader/1.0" },
      }, { timeoutMs: 6000, maxRedirects: 1 });
      if (!fetched.response.ok || new URL(fetched.finalUrl).hostname !== "text.npr.org") return null;
      const html = await readLimitedText(fetched.response, 500_000);
      const $ = cheerio.load(html);
      const body = $(".paragraphs-container").first();
      const readableText = body.text().replace(/\s+/g, " ").trim();
      if (!hasMeaningfulArticleText(readableText, 320)) return null;
      const title = $(".story-title").first().text().trim() || fallbackTitle || "NPR article";
      return {
        title, url: articleUrl,
        articleHtml:cleanReaderHtml(body.html() || "",textUrl),
        html: buildSourceFrameDocument({ title, url: articleUrl, source: source || "NPR", bodyHtml: cleanReaderHtml(body.html() || "", textUrl), note: "NPR's official text edition provides this article." }),
        text: truncateForReaderPayload(readableText, 500_000, "SOURCE TEXT"),
        byline: source || "NPR", siteName: "NPR", status: 200,
        fetchedAt: new Date().toISOString(), extractionMethod: "npr-official-text-source-frame",
      };
    } catch { return null; }
  };

  app.post("/api/news/source-frame", readerApiLimiter, requireSensitiveRead, readerRequestLifetime, async (req, res) => {
    try {
      const { url, fallbackTitle, fallbackContent, source, sourceUrl, sourceType, leagueId, category, apiUrl } = req.body;
      if (!url) {
        return res.status(400).json({ error: "URL is required" });
      }

      const { safeUrl, inputUrl, resolvedVia, unresolvedGoogleNews } = await resolveReaderFetchUrl(url, {
        fallbackTitle,
        fallbackContent,
        source,
        sourceUrl,
      });
      if (unresolvedGoogleNews) {
        const fallbackHtml = buildSourceFrameFallback({
          title: fallbackTitle,
          content: fallbackContent || fallbackTitle,
          source: source || "Google News",
          url: inputUrl,
          reason: "Google News did not expose a verifiable publisher article URL. The secure reader skipped the Google app shell and is showing the feed-provided preview instead.",
        });

        return res.json(decorateReaderPayload({
          title: fallbackTitle || "Google News Article Preview",
          url: inputUrl,
          html: fallbackHtml,
          text: String(fallbackContent || fallbackTitle || ""),
          byline: source || "Google News",
          siteName: source || "Google News",
          status: 0,
          fetchedAt: new Date().toISOString(),
          extractionMethod: "google-news-unresolved-source-frame-fallback",
        }, {
          preferredView: "parsed",
          iframeAvailable: true,
          sourceType,
          diagnostics: { route: "/api/news/source-frame", fallback: true, inputUrl, resolvedUrl: safeUrl, resolvedVia, unresolvedGoogleNews: true },
        }));
      }
      const sportsStructuredFrame = await fetchSportsStructuredSourceFrame({
        url: safeUrl,
        fallbackTitle,
        fallbackContent,
        source,
        sourceType,
        leagueId,
        category,
        apiUrl,
      }).catch((error) => {
        console.warn(`Sports structured source frame failed for ${safeUrl}:`, error?.message || error);
        return null;
      });
      if (sportsStructuredFrame) {
        return res.json(decorateReaderPayload(sportsStructuredFrame, {
          preferredView: "iframe",
          iframeAvailable: true,
          sourceType: sourceType || "sports",
          diagnostics: { route: "/api/news/source-frame", structured: true, inputUrl, resolvedUrl: safeUrl, resolvedVia },
        }));
      }

      const readerCacheKey = normalizeReaderCacheKey(url, sourceUrl, req.headers['accept-language']);
      const recalledHtml = req.body.refresh === true ? null : recallReaderFetchedHtml(readerCacheKey);
      let response: Response;
      let finalUrl = recalledHtml?.fetchedUrl || safeUrl;
      let rawHtml = recalledHtml?.html || "";
      let responseStatus = recalledHtml?.status || 200;
      let fetchedBarrier: ReturnType<typeof publisherAccessBarrier> | undefined;
      let fetchedCheck: string | null | undefined;

      if (!rawHtml) {
      const htmlFetch = beginReaderFetchedHtmlFetch(readerCacheKey, req.body.refresh === true);
      try {
      const fetchResult = await readerSafeExternalFetch(safeUrl, {
        headers: {
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0 Safari/537.36",
          Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
          "Accept-Language": "en-US,en;q=0.8",
        },
      }, { timeoutMs: 8000, maxRedirects: 4 });
      response = fetchResult.response;
      finalUrl = fetchResult.finalUrl;
      responseStatus = response.status;

      if (!response.ok) {
        void response.body?.cancel().catch(() => undefined);
        const fallbackHtml = buildSourceFrameFallback({
          title: fallbackTitle,
          content: fallbackContent,
          source,
          url: finalUrl,
          reason: publisherAnswerReason({ status: response.status }) || PREVIEW_ONLY,
        });

        return res.json(decorateReaderPayload({
          title: fallbackTitle || "Article Source Preview",
          url: safeUrl,
          html: fallbackHtml,
          text: String(fallbackContent || ""),
          byline: source || "External Source",
          siteName: source || "External Source",
          status: response.status,
          fetchedAt: new Date().toISOString(),
          extractionMethod: "source-frame-fallback",
        }, {
          preferredView: "iframe",
          iframeAvailable: true,
          sourceType,
          diagnostics: { route: "/api/news/source-frame", fallback: true, inputUrl, resolvedUrl: finalUrl, resolvedVia },
        }));
      }

      rawHtml = await readLimitedText(response, 1_500_000);
        fetchedBarrier = publisherAccessBarrier(rawHtml, finalUrl, cheerio.load);
        fetchedCheck = publisherAnswerReason({ status: response.status, html: rawHtml });
        if (!fetchedBarrier && !fetchedCheck) {
          htmlFetch.remember({ html: rawHtml, fetchedUrl: finalUrl, status: response.status });
        }
      } finally { htmlFetch.release(); }
      }

      const accessBarrier = fetchedBarrier === undefined ? publisherAccessBarrier(rawHtml, finalUrl, cheerio.load) : fetchedBarrier;
      const browserCheck = fetchedCheck === undefined ? publisherAnswerReason({ status: responseStatus, html: rawHtml }) : fetchedCheck;
      if (accessBarrier || browserCheck) {
        const preview = accessBarrier ? publicPreview(rawHtml, finalUrl, fallbackTitle, fallbackContent, req.body.fallbackOrigin)
          : { text: String(fallbackContent || ''), origin: req.body.fallbackOrigin === 'unified-memory' ? 'unified-memory' : 'feed' };
        const reason = accessBarrier === 'subscribers' ? 'The publisher keeps the full text of this article for its subscribers. Open Source to read it on the publisher’s site.'
          : accessBarrier === 'account' ? 'The publisher asks for an account to read this article. Open Source on the publisher’s site.'
            : accessBarrier === 'restricted' ? 'The publisher limits access to this article. Open Source on the publisher’s site.' : browserCheck!;
        return res.json(decorateReaderPayload({
          title: fallbackTitle || 'Article Source Preview', url: finalUrl,
          html: buildSourceFrameFallback({ title: fallbackTitle, content: preview.text, source, url: finalUrl, reason }),
          text: preview.text, byline: source || 'External Source', siteName: source || 'External Source', status: responseStatus,
          fetchedAt: new Date().toISOString(), extractionMethod: 'publisher-preview-source-frame-fallback',
        }, { preferredView: 'parsed', iframeAvailable: true, sourceType,
          diagnostics: { route: '/api/news/source-frame', fallback: true, accessRestricted: true, previewOrigin: preview.origin, inputUrl, resolvedUrl: finalUrl, resolvedVia } }));
      }

      const $ = cheerio.load(rawHtml);
      prunePublisherHtml($, finalUrl);
      const visibleHtml = $.html();
      const title =
        $("meta[property='og:title']").attr("content") ||
        $("meta[name='twitter:title']").attr("content") ||
        $("title").text() ||
        fallbackTitle ||
        "Article Source";
      const siteName =
        $("meta[property='og:site_name']").attr("content") ||
        source ||
        new URL(safeUrl).hostname.replace(/^www\./, "");
      const byline =
        $("meta[name='author']").attr("content") ||
        $('[rel="author"]').first().text().trim() ||
        siteName;
      const videoMedia = await extractReaderVideoMediaFromHtml(rawHtml, finalUrl, title, siteName).catch((videoError) => {
        console.warn(`Source frame video extraction failed for ${safeUrl}:`, videoError instanceof Error ? videoError.message : videoError);
        return [] as ReaderVideoMedia[];
      });

      let frameHtml = "";
      let extractionMethod = "source-frame-page-snapshot";
      const articleVerified = Boolean(fallbackTitle && verifyPublisherSearchIdentity(rawHtml, finalUrl, fallbackTitle));
      let readableHtml = "";
      let readableText = "";

      try {
        const readableArticle = await withHttpRequestLifetime(req, res, signal => readerParseService.parse(visibleHtml, finalUrl, signal));
        if (readableArticle?.content && hasMeaningfulArticleText(readableArticle.textContent, 320) && isStoryText(readableArticle.textContent, [fallbackTitle, fallbackContent, readableArticle.title], rawHtml, finalUrl)) {
          readableHtml = cleanReaderHtml(readableArticle.content, finalUrl);
          readableText = readableArticle.textContent.replace(/\s+/g, " ").trim();
          extractionMethod = "source-frame-readable-snapshot";
        }
      } catch (readableError: any) {
        console.warn(`Source frame readability failed for ${safeUrl}:`, readableError?.message || readableError);
      }

      if (!readableHtml) {
        const structuredArticle = extractStructuredArticleFromHtml(rawHtml, finalUrl, fallbackTitle, fallbackContent, source);
        if (structuredArticle && isStoryText(structuredArticle.content, [fallbackTitle, fallbackContent], rawHtml, finalUrl)) {
          readableText = structuredArticle.content;
          readableHtml = structuredArticle.htmlContent;
          extractionMethod = `${structuredArticle.extractionMethod}-source-frame`;
        }
      }

      if (!readableHtml && publisherExplicitlyPublic(rawHtml, finalUrl, cheerio.load)) {
        const ampArticle = await fetchAmpStructuredArticle({
          html: rawHtml,
          pageUrl: finalUrl,
          fallbackTitle,
          fallbackContent,
          source,
        }).catch((ampError) => {
          console.warn(`AMP reader rescue failed for ${safeUrl}:`, ampError?.message || ampError);
          return null;
        });
        if (ampArticle) {
          readableText = ampArticle.content;
          readableHtml = ampArticle.htmlContent;
          extractionMethod = `${ampArticle.extractionMethod}-source-frame`;
        }
      }

      if (!readableHtml) {
        const paragraphs = $("p")
          .map((_, el) => $(el).text().replace(/\s+/g, " ").trim())
          .get()
          .filter((text) => text.length > 55)
          .slice(0, 80);
        const paragraphText = paragraphs.join("\n\n");
        if (hasMeaningfulArticleText(paragraphText, 320) && isStoryText(paragraphText, [fallbackTitle, fallbackContent], rawHtml, finalUrl)) {
          readableText = paragraphText;
          readableHtml = paragraphs.map((paragraph) => `<p>${escapeArticleHtml(paragraph)}</p>`).join("");
          extractionMethod = "source-frame-paragraph-snapshot";
        }
      }

      if (!readableHtml) {
        const nprArticle = await nprTextFrame(finalUrl, fallbackTitle, source);
        if (nprArticle) return res.json(decorateReaderPayload(attachReaderVideoMedia(nprArticle, videoMedia), {
          preferredView: "iframe", iframeAvailable: true, sourceType,
          diagnostics: { route: "/api/news/source-frame", officialTextFallback: true, inputUrl, resolvedUrl: finalUrl, resolvedVia, reason: "thin-direct-html" },
        }));
        const rescueArticle = !publisherExplicitlyPublic(rawHtml, finalUrl, cheerio.load) ? null : await extractJinaReaderArticle({
          url: finalUrl,
          fallbackTitle,
          fallbackContent,
          source,
        }).catch(() => null);
        if (rescueArticle) {
          return res.json(decorateReaderPayload(attachReaderVideoMedia({
            title: rescueArticle.title,
            url: rescueArticle.sourceUrl || finalUrl,
            html: buildSourceFrameDocument({
              title: rescueArticle.title,
              url: rescueArticle.sourceUrl || finalUrl,
              source: rescueArticle.siteName || source || "Reader Rescue",
              bodyHtml: rescueArticle.htmlContent,
              note: "Rendered through the reader-rescue text path after the direct page loaded without enough readable article text.",
            }),
            text: rescueArticle.content,
            byline: rescueArticle.byline,
            siteName: rescueArticle.siteName,
            status: responseStatus,
            fetchedAt: new Date().toISOString(),
            extractionMethod: "jina-reader-rescue-source-frame",
          }, videoMedia), {
            preferredView: "iframe",
            iframeAvailable: true,
            sourceType,
            diagnostics: { route: "/api/news/source-frame", rescue: true, inputUrl, resolvedUrl: finalUrl, resolvedVia, reason: "thin-direct-html" },
          }));
        }
      }

      if (readableHtml) {
        frameHtml = buildSourceFrameDocument({
          title,
          url: finalUrl,
          source: siteName,
          bodyHtml: readableHtml,
          note: "Publisher article text captured for reading. Open Source to view the publisher page.",
        });
      } else if (rawHtml.length > 1_400_000) {
        frameHtml = buildSourceFrameFallback({
          title,
          content: fallbackContent,
          source: siteName,
          url: finalUrl,
          reason: "Only a publisher preview is available for this page. Open Source to continue reading.",
        });
        extractionMethod = "source-frame-size-fallback";
      } else {
        frameHtml = sanitizeSourceFrameHtml(visibleHtml, finalUrl);
        const sanitizedText = textFromHtml(frameHtml);
        const sanitizedTooLarge = frameHtml.length > 1_400_000;
        const sanitizedTooThin = !hasMeaningfulArticleText(sanitizedText, 220);
        if (sanitizedTooLarge || sanitizedTooThin) {
          frameHtml = buildSourceFrameFallback({
            title,
            content: fallbackContent,
            source: siteName,
            url: finalUrl,
            reason: sanitizedTooLarge
              ? "Only a publisher preview is available for this page. Open Source to continue reading."
              : publisherAnswerReason({ status: responseStatus, html: rawHtml }) || previewReason(rawHtml, finalUrl, cheerio.load),
          });
          extractionMethod = sanitizedTooLarge
            ? "source-frame-size-fallback"
            : "source-frame-empty-snapshot-fallback";
        }
      }

      res.json(decorateReaderPayload(attachReaderVideoMedia({
        title,
        url: finalUrl,
        html: frameHtml,
        text: truncateForReaderPayload(readableText || (/fallback/.test(extractionMethod) ? String(fallbackContent || '') : textFromHtml(frameHtml)), 500_000, "SOURCE TEXT"),
        byline,
        siteName,
        status: responseStatus,
        fetchedAt: new Date().toISOString(),
        extractionMethod,
        articleVerified: articleVerified && Boolean(readableHtml) && extractionMethod !== "source-frame-paragraph-snapshot",
        articleHtml: readableHtml || undefined,
      }, videoMedia), {
        preferredView: "iframe",
        iframeAvailable: Boolean(frameHtml),
        sourceType,
        diagnostics: { route: "/api/news/source-frame", inputUrl, finalUrl, resolvedUrl: safeUrl, resolvedVia },
      }));
    } catch (error: any) {
      console.error("Error building source frame:", error);
      if (currentReaderSignal()?.aborted || res.destroyed) return;
      res.json(decorateReaderPayload({
        title: req.body?.fallbackTitle || "Article Source Preview",
        url: req.body?.url || "",
        html: buildSourceFrameFallback({
          title: req.body?.fallbackTitle,
          content: req.body?.fallbackContent,
          source: req.body?.source,
          url: req.body?.url,
          reason: req.body?.fallbackOrigin === "unified-memory"
            ? "The publisher could not be reached, so this view shows the text retained in Unified Memory for this article. It may cover only part of the publication."
            : "The secure iframe source snapshot could not be generated, so this view is showing the feed-provided preview.",
        }),
        text: String(req.body?.fallbackContent || ""),
        byline: req.body?.source || "External Source",
        siteName: req.body?.source || "External Source",
        status: 0,
        fetchedAt: new Date().toISOString(),
        extractionMethod: "source-frame-error-fallback",
        error: error?.message || "Failed to build source frame",
      }, {
        preferredView: "iframe",
        iframeAvailable: true,
        sourceType: req.body?.sourceType,
        diagnostics: { route: "/api/news/source-frame", fallback: true, error: error?.message || "Failed to build source frame" },
      }));
    }
  });

  // Parse Article Content
  app.post("/api/news/parse", readerApiLimiter, requireSensitiveRead, readerRequestLifetime, async (req, res) => {
    try {
      const { url, fallbackTitle, fallbackContent, source, sourceUrl, sourceType, leagueId, category, apiUrl } = req.body;
      if (!url) {
        return res.status(400).json({ error: "URL is required" });
      }
      const { safeUrl, inputUrl, resolvedVia, unresolvedGoogleNews } = await resolveReaderFetchUrl(url, {
        fallbackTitle,
        fallbackContent,
        source,
        sourceUrl,
      });
      if (unresolvedGoogleNews) {
        return res.json(decorateReaderPayload({
          ...buildFallbackArticle({
            fallbackTitle,
            fallbackContent,
            source,
            reason: "Google News did not expose a verifiable publisher article URL. The secure reader skipped the Google app shell and is showing the feed-provided preview instead.",
          }),
          sourceUrl: inputUrl,
          extractionMethod: "google-news-unresolved-fallback",
        }, {
          preferredView: "parsed",
          iframeAvailable: false,
          sourceType,
          diagnostics: { route: "/api/news/parse", fallback: true, inputUrl, resolvedUrl: safeUrl, resolvedVia, unresolvedGoogleNews: true },
        }));
      }

      const espnStructuredArticle = await fetchEspnStructuredArticle(safeUrl, fallbackTitle, fallbackContent, { leagueId, category, apiUrl }).catch((error) => {
        console.warn(`ESPN structured article lookup failed for ${safeUrl}:`, error?.message || error);
        return null;
      });
      if (espnStructuredArticle) {
        return res.json(decorateReaderPayload(espnStructuredArticle, {
          preferredView: "parsed",
          iframeAvailable: false,
          sourceType: sourceType || "sports",
          diagnostics: { route: "/api/news/parse", structured: true, inputUrl, resolvedUrl: safeUrl, resolvedVia },
        }));
      }

      // NPR publishes a lightweight, official text edition. Prefer it for
      // recognized story IDs rather than waiting for the script-heavy page
      // and then repeating a second recovery fetch in the bundle.
      const nprArticle=await nprTextFrame(safeUrl,fallbackTitle,source);
      if(nprArticle)return res.json(decorateReaderPayload({
        title:nprArticle.title,content:nprArticle.text,htmlContent:nprArticle.articleHtml,
        sourceUrl:safeUrl,byline:nprArticle.byline,siteName:'NPR',length:nprArticle.text.length,
        excerpt:nprArticle.text.slice(0,320),extractionMethod:'npr-official-text',
      },{preferredView:'parsed',iframeAvailable:false,sourceType,
        diagnostics:{route:'/api/news/parse',fallback:false,inputUrl,resolvedUrl:safeUrl,resolvedVia,extractionMethod:'npr-official-text'}}));

      const readerCacheKey = normalizeReaderCacheKey(url, sourceUrl, req.headers['accept-language']);
      let html = "";
      let fetchedUrl = safeUrl;
      // What the publisher answered, so a preview can say plainly why it is one.
      let publisherStatus = 0, connectionRefused = false;
      let fetchedBarrier: ReturnType<typeof publisherAccessBarrier> | undefined;
      let fetchedCheck: string | null | undefined;
      // The page as the reader's own window shows it. A subscribers' article stays on the publisher's page.
      const shownPage = readerPage(req.body.page, safeUrl);
      if (shownPage && forSubscribers(shownPage.html, shownPage.url, cheerio.load)) {
        return res.json(decorateReaderPayload(buildFallbackArticle({ fallbackTitle, fallbackContent, source, reason: previewReason(shownPage.html, shownPage.url, cheerio.load) }), {
          preferredView: "parsed", iframeAvailable: false, sourceType,
          diagnostics: { route: "/api/news/parse", fallback: true, accessRestricted: true, inputUrl, resolvedUrl: safeUrl, resolvedVia, shownPage: true, subscribers: true },
        }));
      }
      // An explicit Reader retry gets fresh publisher bytes; source-frame then
      // reuses the newly retained HTML instead of fetching the same page twice.
      const recalledHtml = req.body.refresh === true || shownPage ? null : recallReaderFetchedHtml(readerCacheKey);
      if (shownPage) {
        html = shownPage.html;
        fetchedUrl = shownPage.url;
      } else if (recalledHtml?.html) {
        html = recalledHtml.html;
        fetchedUrl = recalledHtml.fetchedUrl || safeUrl;
      } else {
        const htmlFetch = beginReaderFetchedHtmlFetch(readerCacheKey, req.body.refresh === true);
        try {
        const { response, finalUrl } = await readerSafeExternalFetch(safeUrl, {
          headers: {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36',
            'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8',
            'Accept-Language': 'en-US,en;q=0.5'
          }
        }, { timeoutMs: 8000, maxRedirects: 4 });
        fetchedUrl = finalUrl;
        publisherStatus = response.status;
        
        if (response.ok) {
          html = await readLimitedText(response, 1_500_000);
          fetchedBarrier = publisherAccessBarrier(html, fetchedUrl, cheerio.load);
          fetchedCheck = publisherAnswerReason({ status: response.status, html });
          if (!fetchedBarrier && !fetchedCheck) {
            htmlFetch.remember({ html, fetchedUrl, status: response.status });
          }
        } else void response.body?.cancel().catch(() => undefined);
        } catch (fetchError) {
        connectionRefused = !/time|abort/i.test(`${(fetchError as Error)?.name} ${(fetchError as { code?: string })?.code || ''} ${(fetchError as Error)?.message}`);
        console.warn(`Fetch failed for ${url}, using fallback.`);
        } finally { htmlFetch.release(); }
      }

      if (html) {
        const accessBarrier = fetchedBarrier === undefined ? publisherAccessBarrier(html, fetchedUrl, cheerio.load) : fetchedBarrier;
        const browserCheck = fetchedCheck === undefined ? publisherAnswerReason({ status: publisherStatus, html }) : fetchedCheck;
        if (accessBarrier || browserCheck) {
          // A browser-rendered subscriber page may be signed in. Keep its feed
          // preview only; never turn that session's page into an app source.
          const preview = accessBarrier && !shownPage ? publicPreview(html, fetchedUrl, fallbackTitle, fallbackContent, req.body.fallbackOrigin)
            : { text: String(fallbackContent || ''), origin: req.body.fallbackOrigin === 'unified-memory' ? 'unified-memory' : 'feed' };
          const reason = accessBarrier === 'subscribers' ? 'The publisher keeps the full text of this article for its subscribers. Open Source to read it on the publisher’s site.'
            : accessBarrier === 'account' ? 'The publisher asks for an account to read this article. Open Source on the publisher’s site.'
              : accessBarrier === 'restricted' ? 'The publisher limits access to this article. Open Source on the publisher’s site.' : browserCheck!;
          return res.json(decorateReaderPayload({
            ...buildFallbackArticle({ fallbackTitle, fallbackContent: preview.text, source, reason: preview.origin === 'publisher-description' ? `${reason} This preview is the publisher’s description.` : reason }),
            sourceUrl: fetchedUrl, extractionMethod: 'publisher-preview-fallback',
          }, { preferredView: 'parsed', iframeAvailable: false, sourceType,
            diagnostics: { route: '/api/news/parse', fallback: true, accessRestricted: true, previewOrigin: preview.origin, inputUrl, resolvedUrl: fetchedUrl, resolvedVia, ...(publisherStatus ? { publisherStatus } : {}) } }));
        }
      }

      let parsedVideoMedia: ReaderVideoMedia[] = [];
      if (html) {
        parsedVideoMedia = await extractReaderVideoMediaFromHtml(html, fetchedUrl, fallbackTitle, source).catch((videoError) => {
          console.warn(`Reader parse video extraction failed for ${safeUrl}:`, videoError instanceof Error ? videoError.message : videoError);
          return [] as ReaderVideoMedia[];
        });
        const article = await withHttpRequestLifetime(req, res, signal => readerParseService.parse(html, fetchedUrl, signal)).catch((parseError) => {
          currentReaderSignal()?.throwIfAborted();
          // A busy/failed CPU worker must not skip the already-fetched public
          // article's structured and paragraph extraction paths.
          console.warn(`Reader readability failed for ${safeUrl}:`, parseError instanceof Error ? parseError.message : parseError);
          return null;
        });

        const about = [fallbackTitle, fallbackContent, article?.title];
        if (article && hasMeaningfulArticleText(article.textContent, 320) && isStoryText(article.textContent, about, html, fetchedUrl)) {
          return res.json(decorateReaderPayload(attachReaderVideoMedia({
            title: article.title,
            content: article.textContent,
            htmlContent: cleanReaderHtml(article.content, fetchedUrl),
            excerpt: article.excerpt,
            byline: article.byline,
            siteName: article.siteName,
            length: article.length,
            sourceUrl: fetchedUrl,
            ...(article.publisherCanonicalUrl ? { publisherCanonicalUrl: article.publisherCanonicalUrl } : {}),
            extractionMethod: "readability",
          }, parsedVideoMedia), {
            preferredView: "parsed",
            iframeAvailable: false,
            sourceType,
            diagnostics: { route: "/api/news/parse", inputUrl, url: fetchedUrl, resolvedUrl: safeUrl, resolvedVia },
          }));
        }

        const structuredArticle = extractStructuredArticleFromHtml(html, fetchedUrl, fallbackTitle, fallbackContent, source);
        if (structuredArticle && isStoryText(structuredArticle.content, about, html, fetchedUrl)) {
          return res.json(decorateReaderPayload(attachReaderVideoMedia({ ...structuredArticle, sourceUrl: fetchedUrl }, parsedVideoMedia), {
            preferredView: "parsed",
            iframeAvailable: false,
            sourceType,
            diagnostics: { route: "/api/news/parse", structuredHtml: true, inputUrl, url: fetchedUrl, resolvedUrl: safeUrl, resolvedVia },
          }));
        }

        const ampArticle = shownPage || !publisherExplicitlyPublic(html, fetchedUrl, cheerio.load) ? null : await fetchAmpStructuredArticle({
          html,
          pageUrl: fetchedUrl,
          fallbackTitle,
          fallbackContent,
          source,
        }).catch((ampError) => {
          console.warn(`AMP parse rescue failed for ${safeUrl}:`, ampError?.message || ampError);
          return null;
        });
        if (ampArticle && isStoryText(ampArticle.content, about, html, fetchedUrl)) {
          return res.json(decorateReaderPayload(attachReaderVideoMedia(ampArticle, parsedVideoMedia), {
            preferredView: "parsed",
            iframeAvailable: false,
            sourceType,
            diagnostics: { route: "/api/news/parse", amp: true, inputUrl, url: ampArticle.sourceUrl || fetchedUrl, resolvedUrl: safeUrl, resolvedVia },
          }));
        }

        // Fallback to paragraph extraction if Readability/structured paths fail but the body still has enough real article text.
        const $ = cheerio.load(html);
        prunePublisherHtml($, fetchedUrl);
        const paragraphs = $("p").map((_, el) => $(el).text().replace(/\s+/g, " ").trim()).get().filter((text) => text.length > 50);
        const content = paragraphs.join("\n\n");
        if (hasMeaningfulArticleText(content, 320) && isStoryText(content, about, html, fetchedUrl)) {
          const htmlContent = paragraphs.map((paragraph) => `<p>${escapeArticleHtml(paragraph)}</p>`).join("");
          return res.json(decorateReaderPayload(attachReaderVideoMedia({
            title: $("meta[property='og:title']").attr("content") || $("title").text() || fallbackTitle || "Article",
            content,
            htmlContent,
            excerpt: paragraphs[0],
            byline: readMetaContent($, ["meta[name='author']", "meta[property='article:author']", "[rel='author']"]) || source || "Unknown",
            siteName: readMetaContent($, ["meta[property='og:site_name']"]) || source || "External Source",
            length: content.length,
            sourceUrl: fetchedUrl,
            extractionMethod: "html-paragraphs",
          }, parsedVideoMedia), {
            preferredView: "parsed",
            iframeAvailable: false,
            sourceType,
            diagnostics: { route: "/api/news/parse", inputUrl, url: fetchedUrl, resolvedUrl: safeUrl, resolvedVia },
          }));
        }
      }

      const rescueArticle = shownPage || !html || !publisherExplicitlyPublic(html, fetchedUrl, cheerio.load) ? null : await extractJinaReaderArticle({
        url: fetchedUrl || safeUrl,
        fallbackTitle,
        fallbackContent,
        source,
      }).catch(() => null);
      if (rescueArticle) {
        return res.json(decorateReaderPayload(attachReaderVideoMedia(rescueArticle, parsedVideoMedia), {
          preferredView: "parsed",
          iframeAvailable: false,
          sourceType,
          diagnostics: { route: "/api/news/parse", rescue: true, inputUrl, url: rescueArticle.sourceUrl || fetchedUrl || safeUrl, resolvedUrl: safeUrl, resolvedVia, reason: html ? "thin-direct-html" : "direct-fetch-failed" },
        }));
      }

      if (parsedVideoMedia.length) {
        return res.json(decorateReaderPayload(attachReaderVideoMedia(buildFallbackArticle({
          fallbackTitle,
          fallbackContent,
          source,
          reason: html && forSubscribers(html, fetchedUrl, cheerio.load) ? previewReason(html, fetchedUrl, cheerio.load) : "This page has a video and little text. The video is here. Open Source to read the rest on the publisher’s site.",
        }), parsedVideoMedia), {
          preferredView: "parsed",
          iframeAvailable: false,
          sourceType,
          diagnostics: { route: "/api/news/parse", videoOnly: true, inputUrl, url: fetchedUrl, resolvedUrl: safeUrl, resolvedVia },
        }));
      }

      // Fallback if parsing fails or fetch fails
      res.json(decorateReaderPayload(buildFallbackArticle({
        fallbackTitle,
        fallbackContent,
        source,
        reason: publisherAnswerReason({ status: publisherStatus, failed: !html, refused: connectionRefused, html }) || (html ? previewReason(html, fetchedUrl, cheerio.load) : PREVIEW_ONLY),
      }), {
        preferredView: "parsed",
        iframeAvailable: false,
        sourceType,
        diagnostics: { route: "/api/news/parse", fallback: true, publisherUnavailable: !html, inputUrl, resolvedUrl: safeUrl, resolvedVia, ...(publisherStatus ? { publisherStatus } : {}) },
      }));

    } catch (error: any) {
      console.error("Error parsing article:", error);
      if (currentReaderSignal()?.aborted || res.destroyed) return;
      const fallbackContent = req.body?.fallbackContent;
      if (fallbackContent || req.body?.fallbackTitle) {
        return res.json(decorateReaderPayload(buildFallbackArticle({
          fallbackTitle: req.body?.fallbackTitle,
          fallbackContent,
          source: req.body?.source,
          reason: "The article parser hit an extraction error, so the secure reader is showing the app's feed-provided article preview.",
        }), {
          preferredView: "parsed",
          iframeAvailable: false,
          sourceType: req.body?.sourceType,
          diagnostics: { route: "/api/news/parse", fallback: true, publisherUnavailable: true, error: error?.message || "Failed to parse article" },
        }));
      }
      res.status(500).json({ error: error.message || "Failed to parse article" });
    }
  });

  // END PRESERVED ARTICLE READER
  // The scrape adapter retains the same helper identities and closure.
  return { extractJinaReaderArticle, extractStructuredArticleFromHtml, hasMeaningfulArticleText };
}
