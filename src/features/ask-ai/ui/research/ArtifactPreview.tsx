import React, { useCallback, useEffect, useRef, useState } from 'react';
import DOMPurify from 'dompurify';
import { RESEARCH_COMPUTATION_FRAME_URL } from '../../../../shared/researchRuntimePaths';

export const MAX_ARTIFACT_BYTES = 64 * 1024;
export const MAX_ARTIFACT_RUN_CODE_BYTES = 32 * 1024;
export const MAX_ARTIFACT_OUTPUT_BYTES = 128 * 1024;
export const ARTIFACT_RUN_TIMEOUT_MS = 1500;

const ARTIFACT_FRAME_URL = RESEARCH_COMPUTATION_FRAME_URL;

const PREVIEW_CSP = [
  "default-src 'none'",
  "script-src 'none'",
  "style-src 'unsafe-inline'",
  "img-src 'none'",
  "media-src 'none'",
  "font-src 'none'",
  "connect-src 'none'",
  "frame-src 'none'",
  "child-src 'none'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "navigate-to 'none'",
  "manifest-src 'none'",
  "worker-src 'none'",
].join('; ');

const PREVIEW_TAGS = [
  'abbr', 'article', 'b', 'blockquote', 'br', 'caption', 'circle', 'cite', 'clipPath', 'code',
  'dd', 'defs', 'div', 'dl', 'dt', 'ellipse', 'em', 'figcaption', 'figure', 'g', 'h1', 'h2',
  'h3', 'h4', 'h5', 'h6', 'hr', 'i', 'li', 'line', 'linearGradient', 'main', 'ol', 'p',
  'path', 'polygon', 'polyline', 'radialGradient', 'rect', 'section', 'small', 'span', 'stop', 'marker', 'desc',
  'strong', 'style', 'sub', 'sup', 'svg', 'table', 'tbody', 'td', 'text', 'tfoot', 'th',
  'thead', 'title', 'tr', 'tspan', 'u', 'ul',
];

const PREVIEW_ATTRIBUTES = [
  'align', 'class', 'colspan', 'cx', 'cy', 'd', 'dominant-baseline', 'fill', 'fill-rule',
  'font-family', 'font-size', 'font-weight', 'height', 'id', 'offset', 'opacity', 'points',
  'preserveAspectRatio', 'r', 'role', 'rowspan', 'rx', 'ry', 'scope', 'stop-color',
  'stop-opacity', 'stroke', 'stroke-dasharray', 'stroke-dashoffset', 'stroke-linecap',
  'stroke-linejoin', 'stroke-width', 'style', 'text-anchor', 'title', 'transform', 'viewBox',
  'width', 'x', 'x1', 'x2', 'xmlns', 'y', 'y1', 'y2',
  'marker-end', 'marker-start', 'marker-mid', 'markerWidth', 'markerHeight', 'markerUnits', 'orient', 'refX', 'refY',
];

type Props = { language: string; code: string };
type ArtifactKind = 'svg' | 'html' | 'json' | 'image';
type ArtifactOutput = { kind: ArtifactKind; content: string };
type RunState = { source: string; status: 'running' | 'complete' | 'error'; output?: ArtifactOutput; error?: string };
type ActiveRun = {
  port: MessagePort | null;
  timeout: number;
  token: number;
  source: string;
  codeSent: boolean;
};

function makePreviewDocument(source: string) {
  return '<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="'
    + PREVIEW_CSP
    + '"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body>'
    + source
    + '</body></html>';
}

function sanitizeArtifact(source: string) {
  return DOMPurify.sanitize(source, {
    ALLOWED_TAGS: PREVIEW_TAGS,
    ALLOWED_ATTR: PREVIEW_ATTRIBUTES,
    ALLOW_ARIA_ATTR: false,
    ALLOW_DATA_ATTR: false,
  });
}

function isRecordWithKeys(value: unknown, expectedKeys: string[]): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  try {
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) return false;
    const keys = Reflect.ownKeys(value);
    if (keys.length !== expectedKeys.length || expectedKeys.some((key) => !keys.includes(key))) return false;
    return expectedKeys.every((key) => {
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      return Boolean(descriptor && 'value' in descriptor);
    });
  } catch {
    return false;
  }
}

function hasValidImageSignature(content: string): boolean {
  const match = /^data:image\/(png|jpeg);base64,([A-Za-z0-9+/]+={0,2})$/.exec(content);
  if (!match) return false;
  const base64 = match[2];
  if (base64.length % 4 !== 0 || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(base64)) return false;
  try {
    const binary = atob(base64);
    if (!binary.length || binary.length > 96 * 1024 || btoa(binary) !== base64) return false;
    if (match[1] === 'png') {
      return binary.length >= 8
        && binary.charCodeAt(0) === 0x89 && binary.charCodeAt(1) === 0x50
        && binary.charCodeAt(2) === 0x4e && binary.charCodeAt(3) === 0x47
        && binary.charCodeAt(4) === 0x0d && binary.charCodeAt(5) === 0x0a
        && binary.charCodeAt(6) === 0x1a && binary.charCodeAt(7) === 0x0a;
    }
    return binary.length >= 3
      && binary.charCodeAt(0) === 0xff && binary.charCodeAt(1) === 0xd8
      && binary.charCodeAt(2) === 0xff;
  } catch {
    return false;
  }
}

function validateArtifactOutput(value: unknown): ArtifactOutput | null {
  if (!isRecordWithKeys(value, ['kind', 'content'])) return null;
  const kind = value.kind;
  const content = value.content;
  if (!['svg', 'html', 'json', 'image'].includes(String(kind)) || typeof content !== 'string' || !content) return null;
  if (new TextEncoder().encode(content).byteLength > MAX_ARTIFACT_OUTPUT_BYTES) return null;
  if (kind === 'json') {
    try { JSON.parse(content); } catch { return null; }
  }
  if (kind === 'image' && !hasValidImageSignature(content)) return null;
  return { kind: kind as ArtifactKind, content };
}

function isFrameMessage(value: unknown, type: 'ready', token: number): boolean {
  return isRecordWithKeys(value, ['type', 'token']) && value.type === type && value.token === token;
}

function frameError(value: unknown, token: number): string | null {
  if (!isRecordWithKeys(value, ['type', 'token', 'error']) || value.type !== 'error' || value.token !== token || typeof value.error !== 'string') return null;
  return value.error.slice(0, 300) || 'The code failed.';
}

function frameResult(value: unknown, token: number): unknown | null {
  if (!isRecordWithKeys(value, ['type', 'token', 'output']) || value.type !== 'result' || value.token !== token) return null;
  return value.output;
}

function outputMimeAndExtension(output: ArtifactOutput) {
  switch (output.kind) {
    case 'svg': return { mime: 'image/svg+xml', extension: 'svg' };
    case 'html': return { mime: 'text/html;charset=utf-8', extension: 'html' };
    case 'json': return { mime: 'application/json;charset=utf-8', extension: 'json' };
    case 'image': return output.content.startsWith('data:image/png;')
      ? { mime: 'image/png', extension: 'png' }
      : { mime: 'image/jpeg', extension: 'jpg' };
  }
}

function blobForOutput(output: ArtifactOutput): Blob {
  if (output.kind !== 'image') {
    const content = output.kind === 'svg' || output.kind === 'html' ? sanitizeArtifact(output.content) : output.content;
    return new Blob([content], { type: outputMimeAndExtension(output).mime });
  }
  const base64 = output.content.slice(output.content.indexOf(',') + 1);
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return new Blob([bytes], { type: outputMimeAndExtension(output).mime });
}

export default function ArtifactPreview({ language, code }: Props) {
  const [previewSource, setPreviewSource] = useState<string | null>(null);
  const [runState, setRunState] = useState<RunState | null>(null);
  const [sourceNotice, setSourceNotice] = useState('');
  const activeRunRef = useRef<ActiveRun | null>(null);
  const [executionFrame, setExecutionFrame] = useState<{ source: string; token: number } | null>(null);
  const runTokenRef = useRef(0);
  const downloadUrlsRef = useRef(new Set<string>());
  const downloadTimersRef = useRef(new Set<number>());
  const normalizedLanguage = language.toLowerCase();
  const previewable = normalizedLanguage === 'html' || normalizedLanguage === 'svg';
  const runnable = normalizedLanguage === 'javascript' || normalizedLanguage === 'js';
  const tooLarge = new TextEncoder().encode(code).byteLength > MAX_ARTIFACT_BYTES;
  const runTooLarge = new TextEncoder().encode(code).byteLength > MAX_ARTIFACT_RUN_CODE_BYTES;
  const previewIsCurrent = previewSource !== null && previewSource === code;
  const previewLabel = normalizedLanguage === 'svg' ? 'SVG' : 'HTML';
  const runIsCurrent = runState !== null && runState.source === code;

  const stopActiveRun = useCallback(() => {
    runTokenRef.current += 1;
    const active = activeRunRef.current;
    activeRunRef.current = null;
    if (!active) return;
    window.clearTimeout(active.timeout);
    if (active.port) {
      active.port.onmessage = null;
      active.port.onmessageerror = null;
      try { active.port.close(); } catch { /* Already closed by the frame. */ }
    }
  }, []);

  useEffect(() => () => stopActiveRun(), [code, language, stopActiveRun]);

  useEffect(() => () => {
    for (const timer of downloadTimersRef.current) window.clearTimeout(timer);
    downloadTimersRef.current.clear();
    for (const url of downloadUrlsRef.current) window.URL.revokeObjectURL(url);
    downloadUrlsRef.current.clear();
  }, []);

  const connectArtifactFrame = (frame: HTMLIFrameElement, source: string, token: number) => {
    const active = activeRunRef.current;
    if (!active || active.token !== token || active.source !== source || active.port) return;

    let channel: MessageChannel;
    try {
      channel = new window.MessageChannel();
    } catch {
      stopActiveRun();
      setExecutionFrame(null);
      setRunState({ source, status: 'error', error: 'The code could not be started here.' });
      return;
    }

    active.port = channel.port1;
    const finish = (next: RunState) => {
      if (activeRunRef.current?.token !== token) return;
      stopActiveRun();
      setExecutionFrame(null);
      setRunState(next);
    };

    channel.port1.onmessage = (event: MessageEvent<unknown>) => {
      if (activeRunRef.current?.token !== token) return;
      if (isFrameMessage(event.data, 'ready', token)) {
        if (active.codeSent) return;
        active.codeSent = true;
        try {
          channel.port1.postMessage({ type: 'run', token, code: source });
        } catch {
          finish({ source, status: 'error', error: 'The code could not be started here.' });
        }
        return;
      }
      const error = frameError(event.data, token);
      if (error) {
        finish({ source, status: 'error', error });
        return;
      }
      const candidate = frameResult(event.data, token);
      const output = candidate === null ? null : validateArtifactOutput(candidate);
      if (!output) {
        finish({ source, status: 'error', error: 'The code gave no picture, table or data that can be shown. It must return { kind, content } with the kind svg, html, json or image.' });
        return;
      }
      finish({ source, status: 'complete', output });
    };
    channel.port1.onmessageerror = () => finish({ source, status: 'error', error: 'The result could not be read.' });

    try {
      if (!frame.contentWindow) throw new Error('Frame unavailable');
      // The target is the exact sandboxed frame reference; '*' is required for its opaque origin.
      // Source is sent only over the private port after the fixed wrapper replies ready.
      frame.contentWindow.postMessage({ type: 'connect', token }, '*', [channel.port2]);
    } catch {
      finish({ source, status: 'error', error: 'The code could not be started here.' });
    }
  };

  const runJavaScript = () => {
    stopActiveRun();
    const source = code;
    if (new TextEncoder().encode(source).byteLength > MAX_ARTIFACT_RUN_CODE_BYTES) {
      setRunState({ source, status: 'error', error: 'This code exceeds the 32 KB limit.' });
      return;
    }

    const token = runTokenRef.current;
    setRunState({ source, status: 'running' });
    const timeout = window.setTimeout(() => {
      if (activeRunRef.current?.token !== token) return;
      stopActiveRun();
      setExecutionFrame(null);
      setRunState((previous) => previous?.source === source
        ? { source, status: 'error', error: 'The code was stopped after 1.5 seconds.' }
        : previous);
    }, ARTIFACT_RUN_TIMEOUT_MS);
    activeRunRef.current = { port: null, timeout, token, source, codeSent: false };
    setExecutionFrame({ source, token });
  };

  const downloadBlob = (blob: Blob, filename: string) => {
    try {
      const url = window.URL.createObjectURL(blob);
      downloadUrlsRef.current.add(url);
      const link = document.createElement('a');
      link.href = url;
      link.download = filename;
      link.rel = 'noopener';
      document.body.append(link);
      link.click();
      link.remove();
      const timer = window.setTimeout(() => {
        window.URL.revokeObjectURL(url);
        downloadUrlsRef.current.delete(url);
        downloadTimersRef.current.delete(timer);
      }, 1000);
      downloadTimersRef.current.add(timer);
    } catch {
      setRunState((previous) => previous?.source === code
        ? { ...previous, error: 'The file could not be made.' }
        : previous);
    }
  };
  const downloadOutput = (output: ArtifactOutput) => downloadBlob(blobForOutput(output), 'research-artifact.' + outputMimeAndExtension(output).extension);
  const copySource = async () => {
    try { await navigator.clipboard.writeText(code); setSourceNotice('Code copied'); }
    catch { setSourceNotice('Clipboard unavailable. Select the code to copy it.'); }
  };

  const currentOutput = runIsCurrent && runState?.status === 'complete' ? runState.output ?? null : null;

  return (
    <figure className="research-code-block research-artifact">
      <figcaption>
        <span>{language || 'Code'}</span>
        <div className="research-artifact-actions">
          <button type="button" aria-label="Copy code" onClick={() => void copySource()}>Copy</button>
          <button type="button" aria-label="Download code" onClick={() => downloadBlob(new Blob([code], { type: 'text/plain;charset=utf-8' }), 'research-code.txt')}>Download</button>
          {previewable && !tooLarge && (previewIsCurrent
            ? <button type="button" aria-label="Close and reset preview" onClick={() => setPreviewSource(null)}>Close preview</button>
            : <button type="button" onClick={() => setPreviewSource(code)}>{previewSource === null ? 'Preview' : 'Preview updated code'}</button>)}
          {previewable && previewSource !== null && !previewIsCurrent && <button type="button" onClick={() => setPreviewSource(null)}>Reset preview</button>}
          {runnable && !runTooLarge && <button type="button" onClick={runJavaScript} disabled={runIsCurrent && runState?.status === 'running'}>{runIsCurrent && runState?.status === 'running' ? 'Running…' : 'Run JavaScript'}</button>}
          {runnable && runIsCurrent && runState && <button type="button" onClick={() => { stopActiveRun(); setRunState(null); }}>{runState.status === 'running' ? 'Stop run' : 'Reset run'}</button>}
        </div>
      </figcaption>
      <pre><code>{code}</code></pre>
      {sourceNotice && <p className="research-artifact-status" role="status">{sourceNotice}</p>}
      {previewable && tooLarge && <p className="research-artifact-status" role="note">No preview: this code exceeds the {Math.round(MAX_ARTIFACT_BYTES / 1024)} KB limit.</p>}
      {runnable && runTooLarge && <p className="research-artifact-status" role="note">This code exceeds the {Math.round(MAX_ARTIFACT_RUN_CODE_BYTES / 1024)} KB limit and cannot run here.</p>}
      {previewable && previewSource !== null && !tooLarge && !previewIsCurrent && (
        <p className="research-artifact-status" role="status">The code changed. Open the preview again to see it.</p>
      )}
      {previewable && previewIsCurrent && !tooLarge && (
        <div className="research-artifact-output">
          <iframe
            title={previewLabel + ' artifact preview'}
            sandbox=""
            referrerPolicy="no-referrer"
            srcDoc={makePreviewDocument(sanitizeArtifact(previewSource))}
          />
        </div>
      )}
      {runnable && runState !== null && !runIsCurrent && (
        <p className="research-artifact-status" role="status">The code changed. Run it again for a new result.</p>
      )}
      {runnable && runIsCurrent && runState?.status === 'running' && (
        <>
          {executionFrame?.source === code && (
            <iframe
              title="Isolated artifact execution boundary"
              className="research-artifact-executor"
              hidden
              sandbox="allow-scripts"
              referrerPolicy="no-referrer"
              src={ARTIFACT_FRAME_URL}
              onLoad={(event) => connectArtifactFrame(event.currentTarget, executionFrame.source, executionFrame.token)}
            />
          )}
        </>
      )}
      {runnable && runIsCurrent && runState?.status === 'error' && runState.error && (
        <p className="research-artifact-status" role="status">{runState.error}</p>
      )}
      {runnable && currentOutput && (
        <div className="research-artifact-output">
          {currentOutput.kind === 'svg' || currentOutput.kind === 'html' ? (
            <iframe
              title={currentOutput.kind.toUpperCase() + ' generated artifact preview'}
              sandbox=""
              referrerPolicy="no-referrer"
              srcDoc={makePreviewDocument(sanitizeArtifact(currentOutput.content))}
            />
          ) : currentOutput.kind === 'json' ? (
            <pre className="research-artifact-json"><code>{currentOutput.content}</code></pre>
          ) : (
            <img className="research-artifact-image" src={currentOutput.content} alt="Generated research artifact" />
          )}
          <button type="button" className="ge-btn ge-btn-small" onClick={() => downloadOutput(currentOutput)}>Download artifact</button>
        </div>
      )}
    </figure>
  );
}
