export const OAUTH_ERROR_CODES = [
  'missing_google_oauth_credentials',
  'gmail_oauth_denied',
  'gmail_oauth_missing_code',
  'gmail_oauth_expired',
  'gmail_oauth_failed',
  'missing_x_client_id',
  'x_callback_unavailable',
  'x_oauth_denied',
  'x_oauth_expired',
  'x_oauth_failed',
  'missing_reddit_oauth_credentials',
  'reddit_oauth_denied',
  'reddit_oauth_missing_code',
  'reddit_oauth_expired',
  'reddit_oauth_failed',
  'drive_oauth_denied',
  'drive_oauth_missing_code',
  'drive_oauth_scope',
  'drive_oauth_failed',
] as const;

export type OAuthErrorCode = (typeof OAUTH_ERROR_CODES)[number];

export type OAuthResultEventType =
  | 'GMAIL_AUTH_SUCCESS'
  | 'GMAIL_AUTH_ERROR'
  | 'X_AUTH_SUCCESS'
  | 'X_AUTH_ERROR'
  | 'REDDIT_AUTH_SUCCESS'
  | 'REDDIT_AUTH_ERROR'
  | 'DRIVE_BACKUP_AUTH_SUCCESS'
  | 'DRIVE_BACKUP_AUTH_ERROR';

type OAuthResultPageParams = {
  nonce: string;
  title: string;
  message: string;
  targetOrigin: string;
  eventType: OAuthResultEventType;
  payload?: Record<string, unknown>;
  errorCode?: OAuthErrorCode;
};

function serializeForHtmlData(value: unknown) {
  return JSON.stringify(value)
    .replace(/&/g, '\\u0026')
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

/**
 * Builds the same-origin OAuth popup result without interpolating provider or
 * account text into executable HTML/JavaScript. Dynamic values live in an
 * escaped JSON data block and are rendered with textContent.
 */
export function oauthResultPage(params: OAuthResultPageParams) {
  const eventPayload = {
    ...(params.payload || {}),
    type: params.eventType,
    ...(params.errorCode ? { error: params.errorCode } : {}),
  };
  const result = serializeForHtmlData({
    title: params.title,
    message: params.message,
    targetOrigin: params.targetOrigin,
    eventPayload,
  });

  return `<!doctype html>
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width,initial-scale=1" />
        <title>OAuth result</title>
      </head>
      <body style="background:#080b12;color:#e5faff;font-family:Inter,system-ui,sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;">
        <main style="max-width:560px;padding:28px;border:1px solid rgba(34,211,238,.25);border-radius:24px;background:rgba(15,23,42,.88);box-shadow:0 24px 80px rgba(0,0,0,.45);">
          <h1 id="oauth-result-title" style="font-size:20px;letter-spacing:.18em;text-transform:uppercase;margin:0 0 12px;"></h1>
          <p id="oauth-result-message" aria-live="polite" style="color:#94a3b8;line-height:1.6;margin:0;"></p>
        </main>
        <script nonce="${params.nonce}" id="oauth-result-data" type="application/json">${result}</script>
        <script nonce="${params.nonce}">
          const resultElement = document.getElementById("oauth-result-data");
          const result = JSON.parse(resultElement.textContent || "{}");
          document.title = result.title || "OAuth result";
          document.getElementById("oauth-result-title").textContent = result.title || "OAuth result";
          document.getElementById("oauth-result-message").textContent = result.message || "You may close this window.";
          if (window.opener) {
            window.opener.postMessage(result.eventPayload, result.targetOrigin);
            setTimeout(() => window.close(), 350);
          }
        </script>
      </body>
    </html>`;
}

/**
 * Request diagnostics intentionally retain only the route pathname. Query
 * strings can contain OAuth codes, state, tokens, or provider error details.
 */
export function requestPathForLog(originalUrl: unknown) {
  const raw = String(originalUrl || '').trim();
  if (!raw) return '/';
  try {
    const parsed = new URL(raw, 'http://gods-eye.invalid');
    return parsed.pathname || '/';
  } catch {
    const pathOnly = raw.split(/[?#]/, 1)[0] || '/';
    return pathOnly.startsWith('/') ? pathOnly : `/${pathOnly}`;
  }
}
