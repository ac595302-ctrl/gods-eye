import React from 'react';
import { LockKeyhole } from 'lucide-react';

export function ProviderGlyph({ provider }: { provider: 'gmail' | 'x' | 'reddit' | 'drive' | 'youtube' | 'bluesky' }) {
  // Reddit's mark: the orange disc with the white head, antenna and eyes (owner, 24 Nov 2026: "Reddit logo").
  if (provider === 'reddit') return <svg viewBox="0 0 24 24" className="external-provider-glyph" aria-hidden="true">
    <circle cx="12" cy="12" r="11" fill="#ff4500" />
    <ellipse cx="12" cy="14.2" rx="6.4" ry="4.3" fill="#fff" />
    <circle cx="17.6" cy="10.6" r="1.5" fill="#fff" /><circle cx="6.4" cy="10.6" r="1.5" fill="#fff" />
    <path d="M12 9.9 13.1 5.6l3.3.8" fill="none" stroke="#fff" strokeWidth="1.1" strokeLinecap="round" strokeLinejoin="round" /><circle cx="16.9" cy="6.5" r="1.2" fill="#fff" />
    <circle cx="9.6" cy="13.6" r="1.05" fill="#ff4500" /><circle cx="14.4" cy="13.6" r="1.05" fill="#ff4500" />
    <path d="M9.6 16.1c1.4 1 3.4 1 4.8 0" fill="none" stroke="#ff4500" strokeWidth="0.9" strokeLinecap="round" />
  </svg>;
  // Bluesky's butterfly in its own blue.
  if (provider === 'bluesky') return <svg viewBox="0 0 24 24" className="external-provider-glyph" aria-hidden="true">
    <path fill="#1185fe" d="M5.8 3.9C8.3 5.8 11 9.6 12 11.6c1-2 3.7-5.8 6.2-7.7 1.8-1.3 4.8-2.4 4.8.9 0 .7-.4 5.5-.6 6.3-.8 2.8-3.6 3.5-6.1 3.1 4.4.7 5.5 3.2 3.1 5.7-4.6 4.7-6.6-1.2-7.1-2.7l-.3-.7-.3.7c-.5 1.5-2.5 7.4-7.1 2.7-2.4-2.5-1.3-5 3.1-5.7-2.5.4-5.3-.3-6.1-3.1C1.4 10.3 1 5.5 1 4.8c0-3.3 2.9-2.2 4.8-.9z" />
  </svg>;
  if (provider === 'youtube') return <svg viewBox="0 0 24 24" className="external-provider-glyph" aria-hidden="true">
    <rect x="1.5" y="5" width="21" height="14" rx="4.2" fill="#e0353b" /><path fill="#fff" d="M10 9.2v5.6l4.8-2.8z" />
  </svg>;
  if (provider === 'drive') return <svg viewBox="0 0 24 24" className="external-provider-glyph" aria-hidden="true">
    <path fill="#0f9d58" d="M8.1 3h7.8l6 10.4h-7.8z" /><path fill="#4285f4" d="M21.9 13.4 18 20.2H6l3.9-6.8z" />
    <path fill="#f4b400" d="M2.1 13.4 8.1 3l3.9 6.8-6 10.4z" />
  </svg>;
  if (provider === 'gmail') return <svg viewBox="0 0 24 24" className="external-provider-glyph" aria-hidden="true">
    <path fill="#4285f4" d="M2 6v14h4V9z" /><path fill="#34a853" d="M18 9v11h4V6z" />
    <path fill="#ea4335" d="M2 4h3l7 6 7-6h3v5l-10 8L2 9z" />
    <path fill="#fbbc04" d="M18 9l4-3v3l-4 3z" /><path fill="#c5221f" d="M2 6l4 3v3L2 9z" />
  </svg>;
  return <span className="external-provider-glyph external-x-glyph" aria-hidden="true">𝕏</span>;
}

export function ProviderAvatar({ name, className = '' }: { name: string; className?: string }) {
  const words = name.replace(/<[^>]*>/g, '').trim().split(/\s+/).filter(Boolean);
  const initials = (words.length > 1 ? `${words[0][0]}${words[words.length - 1][0]}` : words[0]?.slice(0, 2) || '?').toUpperCase();
  return <span className={`external-avatar ${className}`} aria-hidden="true">{initials}</span>;
}

/** The service does not take the saved sign-in any more, or it lacks a permission: only a new sign-in helps. */
export const needsSignIn = (error: unknown) => ['not_connected', 'not_authorized', 'scope_missing'].includes(String((error as { code?: unknown } | null)?.code || ''));
export const SignInAgain = ({ onConnect }: { onConnect?: () => void }) => onConnect ? <button type="button" className="ge-btn ge-btn-small mt-3" onClick={onConnect}>Sign in again</button> : null;

export function PrivacyBadge({ children }: { children: React.ReactNode }) {
  return <span className="external-privacy-badge"><LockKeyhole size={13} aria-hidden="true" />{children}</span>;
}
