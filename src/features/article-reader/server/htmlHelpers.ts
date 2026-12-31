import * as cheerio from 'cheerio';

export function createReaderHtmlHelpers() {
  // BEGIN PRESERVED READER HTML HELPERS
  const escapeArticleHtml = (value: unknown) =>
    String(value || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");

  const textFromHtml = (value: unknown) =>
    cheerio
      .load(String(value || ""))("body")
      .text()
      .replace(/\s+/g, " ")
      .trim();
  // END PRESERVED READER HTML HELPERS
  return { escapeArticleHtml, textFromHtml };
}
