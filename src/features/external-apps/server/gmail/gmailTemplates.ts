import type { MissionArtifact, MissionDefinition, MissionRun, MissionSignal } from '../../../../types/missionControl';

export type GmailTemplateSource = 'manual' | 'reply' | 'draft' | 'mission' | 'automation';

export interface GmailDeliverabilityDiagnostics {
  subjectLength: number;
  textLength: number;
  htmlLength: number;
  linkCount: number;
  imageCount: number;
  attachmentCount: number;
  capsRatio: number;
  textToHtmlRatio: number;
  warnings: string[];
  recommendations: string[];
}

export interface PreparedGmailEmail {
  subject: string;
  html: string;
  text: string;
  headers: Record<string, string>;
  diagnostics: GmailDeliverabilityDiagnostics;
}

type Citation = { title: string; url?: string; source?: string };
type TemplateSection = { title: string; body?: string; items?: string[] };

const SUBJECT_MAX = 140;
const BODY_TEXT_MAX = 60_000;
const BODY_HTML_MAX = 180_000;
const SAFE_DEFAULT_SUBJECT = "God's Eye Update";
const SPAMMY_PHRASES = [
  /\bbuy now\b/i,
  /\bact now\b/i,
  /\bfree money\b/i,
  /\bguaranteed profit\b/i,
  /\brisk[-\s]?free\b/i,
  /\bdollar dollar\b/i,
  /\bno obligation\b/i,
  /\bmake money fast\b/i,
];

function clamp(value: string, max: number) {
  if (value.length <= max) return value;
  if (max <= 3) return '.'.repeat(Math.max(0, max));
  return `${value.slice(0, Math.max(0, max - 3)).trimEnd()}...`.slice(0, max);
}

export function escapeEmailHtml(value: unknown) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function stripHtmlToText(value: string) {
  return String(value || '')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n\n')
    .replace(/<\/li>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

function sanitizeOutboundHtml(value: string) {
  return String(value || '')
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<iframe[\s\S]*?<\/iframe>/gi, '')
    .replace(/<object[\s\S]*?<\/object>/gi, '')
    .replace(/<embed[\s\S]*?<\/embed>/gi, '')
    .replace(/\son[a-z]+\s*=\s*"[^"]*"/gi, '')
    .replace(/\son[a-z]+\s*=\s*'[^']*'/gi, '')
    .replace(/\son[a-z]+\s*=\s*[^\s>]+/gi, '')
    .replace(/javascript:/gi, '')
    .slice(0, BODY_HTML_MAX);
}

function safeHref(value: string | undefined) {
  if (!value) return '';
  try {
    const url = new URL(value);
    if (!['http:', 'https:', 'mailto:'].includes(url.protocol)) return '';
    return escapeEmailHtml(url.toString());
  } catch {
    return '';
  }
}

export function normalizeOutboundSubject(value: unknown, fallback = SAFE_DEFAULT_SUBJECT) {
  const subject = String(value || fallback)
    .replace(/[\r\n]+/g, ' ')
    .replace(/[!?]{3,}/g, '!')
    .replace(/\s{2,}/g, ' ')
    .trim() || fallback;
  return clamp(subject, SUBJECT_MAX);
}

function plainTextToHtml(value: string) {
  const paragraphs = String(value || '')
    .replace(/\r\n/g, '\n')
    .split(/\n{2,}/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean);
  if (!paragraphs.length) return '<p></p>';
  return paragraphs
    .map((paragraph) => `<p style="margin:0 0 14px;">${escapeEmailHtml(paragraph).replace(/\n/g, '<br>')}</p>`)
    .join('\n');
}

function countMatches(value: string, pattern: RegExp) {
  return Array.from(value.matchAll(pattern)).length;
}

export function lintGmailContent(input: {
  subject: string;
  html: string;
  text: string;
  attachmentCount?: number;
}): GmailDeliverabilityDiagnostics {
  const text = String(input.text || '');
  const html = String(input.html || '');
  const letters = text.replace(/[^a-z]/gi, '');
  const caps = text.replace(/[^A-Z]/g, '');
  const warnings: string[] = [];
  const recommendations: string[] = [];
  const linkCount = countMatches(html, /<a\b/gi);
  const imageCount = countMatches(html, /<img\b/gi);
  const attachmentCount = Number(input.attachmentCount || 0);
  const capsRatio = letters.length ? caps.length / letters.length : 0;
  const textToHtmlRatio = html.length ? text.length / html.length : 1;

  if (input.subject.length > 110) recommendations.push('Shorten the subject for inbox previews.');
  if (SPAMMY_PHRASES.some((phrase) => phrase.test(`${input.subject} ${text}`))) {
    warnings.push('Message contains language that can look promotional to filters.');
  }
  if (capsRatio > 0.35 && text.length > 80) warnings.push('Message has a high uppercase ratio.');
  if (imageCount > 0 && text.length < 500) warnings.push('Image-heavy emails need more text context.');
  if (attachmentCount > 0) recommendations.push('For mission alerts, prefer source links or files records over attachments.');
  if (linkCount > 12 && text.length < 1_500) recommendations.push('High link density can reduce deliverability; keep only source-critical links.');
  if (text.length < 60) recommendations.push('Add a short human-readable body so the plain-text part is not empty.');

  return {
    subjectLength: input.subject.length,
    textLength: text.length,
    htmlLength: html.length,
    linkCount,
    imageCount,
    attachmentCount,
    capsRatio: Number(capsRatio.toFixed(3)),
    textToHtmlRatio: Number(textToHtmlRatio.toFixed(3)),
    warnings,
    recommendations,
  };
}


function renderEmailShell(input: {
  eyebrow: string;
  title: string;
  subtitle?: string;
  summary?: string;
  sections: TemplateSection[];
  citations: Citation[];
  metadata: Array<{ label: string; value: string }>;
  footer?: string;
}) {
  const sectionHtml = input.sections.map((section) => {
    const items = (section.items || []).slice(0, 8).map((item) => (
      `<li style="margin:0 0 8px;color:#dffbff;line-height:1.55;">${escapeEmailHtml(item)}</li>`
    )).join('');
    return `
      <tr>
        <td style="padding:18px 0 0;">
          <div style="font-size:12px;letter-spacing:2px;text-transform:uppercase;color:#53f0ff;font-weight:800;">${escapeEmailHtml(section.title)}</div>
          ${section.body ? `<p style="margin:10px 0 0;color:#d9e7f3;font-size:15px;line-height:1.65;">${escapeEmailHtml(section.body)}</p>` : ''}
          ${items ? `<ul style="margin:12px 0 0;padding-left:20px;">${items}</ul>` : ''}
        </td>
      </tr>
    `;
  }).join('');

  const citationRows = input.citations.slice(0, 24).map((citation, index) => {
    const href = safeHref(citation.url);
    const title = escapeEmailHtml(citation.title || citation.url || 'Source');
    return `
      <tr>
        <td style="padding:10px 8px;border-top:1px solid #14334a;color:#8ea4b8;font-size:12px;">${index + 1}</td>
        <td style="padding:10px 8px;border-top:1px solid #14334a;color:#dffbff;font-size:13px;font-weight:700;">${escapeEmailHtml(citation.source || 'Source')}</td>
        <td style="padding:10px 8px;border-top:1px solid #14334a;color:#d9e7f3;font-size:13px;">${href ? `<a href="${href}" style="color:#53f0ff;text-decoration:none;">${title}</a>` : title}</td>
      </tr>
    `;
  }).join('');

  const metadataHtml = input.metadata.map((item) => `
    <td style="padding:12px 14px;border:1px solid #173a54;border-radius:12px;background:#081827;">
      <div style="font-size:10px;letter-spacing:1.8px;text-transform:uppercase;color:#879bb2;font-weight:800;">${escapeEmailHtml(item.label)}</div>
      <div style="margin-top:5px;color:#f7fbff;font-size:16px;font-weight:800;">${escapeEmailHtml(item.value)}</div>
    </td>
  `).join('<td style="width:10px;"></td>');

  return sanitizeOutboundHtml(`<!doctype html>
<html>
  <body style="margin:0;padding:0;background:#030915;color:#e8f8ff;font-family:Inter,Arial,sans-serif;">
    <span style="display:none!important;visibility:hidden;opacity:0;color:transparent;height:0;width:0;overflow:hidden;">${escapeEmailHtml(input.summary || input.subtitle || input.title)}</span>
    <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="background:#030915;padding:24px 0;">
      <tr>
        <td align="center" style="padding:0 14px;">
          <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="max-width:760px;border:1px solid #16405a;border-radius:22px;background:#07111f;box-shadow:0 18px 60px rgba(0,0,0,.38);overflow:hidden;">
            <tr>
              <td style="padding:26px 28px 18px;border-bottom:1px solid #113047;background:#081827;">
                <div style="font-size:11px;letter-spacing:2.4px;text-transform:uppercase;color:#53f0ff;font-weight:900;">${escapeEmailHtml(input.eyebrow)}</div>
                <h1 style="margin:10px 0 8px;color:#ffffff;font-size:28px;line-height:1.15;font-weight:900;letter-spacing:.5px;">${escapeEmailHtml(input.title)}</h1>
                ${input.subtitle ? `<p style="margin:0;color:#a9bed0;font-size:14px;line-height:1.55;">${escapeEmailHtml(input.subtitle)}</p>` : ''}
              </td>
            </tr>
            <tr>
              <td style="padding:22px 28px;">
                ${input.summary ? `<p style="margin:0 0 18px;color:#d9e7f3;font-size:16px;line-height:1.65;">${escapeEmailHtml(input.summary)}</p>` : ''}
                ${metadataHtml ? `<table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="margin:0 0 8px;"><tr>${metadataHtml}</tr></table>` : ''}
                <table role="presentation" cellpadding="0" cellspacing="0" width="100%">${sectionHtml}</table>
                ${citationRows ? `
                  <div style="margin-top:22px;font-size:12px;letter-spacing:2px;text-transform:uppercase;color:#53f0ff;font-weight:900;">Sources And Evidence</div>
                  <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="margin-top:10px;border:1px solid #14334a;border-radius:14px;border-collapse:separate;border-spacing:0;overflow:hidden;">${citationRows}</table>
                ` : ''}
                <p style="margin:22px 0 0;color:#8ea4b8;font-size:12px;line-height:1.55;">${escapeEmailHtml(input.footer || "Generated by God's Eye. Review source evidence before acting on time-sensitive conclusions.")}</p>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`);
}




function optionalListUnsubscribeHeaders() {
  const email = String(process.env.GODS_EYE_UNSUBSCRIBE_EMAIL || '').trim();
  const url = String(process.env.GODS_EYE_UNSUBSCRIBE_URL || '').trim();
  const values: string[] = [];
  if (email && /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email)) values.push(`<mailto:${email}>`);
  if (url) {
    try {
      const parsed = new URL(url);
      if (parsed.protocol === 'https:') values.push(`<${parsed.toString()}>`);
    } catch {
      // Ignore invalid unsubscribe URLs. Better no header than a fake one.
    }
  }
  if (!values.length) return {};
  return {
    'List-Unsubscribe': values.join(', '),
    ...(url.startsWith('https://') ? { 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' } : {}),
  };
}

export function prepareOutboundGmailEmail(input: {
  subject: unknown;
  html?: string;
  text?: string;
  sourceType?: GmailTemplateSource;
  attachmentCount?: number;
  missionId?: string;
  runId?: string;
}) : PreparedGmailEmail {
  const sourceType = input.sourceType || 'manual';
  const subject = normalizeOutboundSubject(input.subject);
  const rawText = String(input.text || '').trim();
  const rawHtml = String(input.html || '').trim();
  const text = clamp(rawText || stripHtmlToText(rawHtml) || ' ', BODY_TEXT_MAX);
  const html = rawHtml
    ? sanitizeOutboundHtml(rawHtml)
    : renderEmailShell({
      eyebrow: sourceType === 'reply' ? "God's Eye Reply" : "God's Eye Message",
      title: subject,
      summary: text,
      sections: [],
      citations: [],
      metadata: [],
      footer: sourceType === 'manual' || sourceType === 'reply'
        ? "Sent from God's Eye through the connected Gmail account."
        : "Generated by God's Eye Sentinel.",
    }) || plainTextToHtml(text);
  const diagnostics = lintGmailContent({ subject, html, text, attachmentCount: input.attachmentCount });
  const headers: Record<string, string> = {
    'X-Gods-Eye-Message-Type': sourceType,
    ...(input.missionId ? { 'X-Gods-Eye-Mission-ID': input.missionId } : {}),
    ...(input.runId ? { 'X-Gods-Eye-Run-ID': input.runId } : {}),
    ...(sourceType === 'mission' || sourceType === 'automation'
      ? {
        'Auto-Submitted': 'auto-generated',
        'X-Auto-Response-Suppress': 'All',
        ...optionalListUnsubscribeHeaders(),
      }
      : {}),
  };
  return { subject, html, text, headers, diagnostics };
}
