import type { OriginalKind } from './originalKinds';

/** Opening files from an account (22 Dec 2026): what the window and the server say to each other. The connection belongs
 * to External Apps; the documents belong to Report Studio. */
export type AccountProvider = 'google' | 'microsoft';
export const ACCOUNT_NAMES: Record<AccountProvider, string> = { google: 'Google Drive', microsoft: 'OneDrive' };
export type AccountView = {
  /** The app has its own ID at the account's maker (the owner fills it in once). */
  ready: boolean;
  /** What to fill in, and the address to give there. */
  missing?: string[]; returnAddress?: string;
  connected: boolean; account?: string;
};
export type AccountViews = Record<AccountProvider, AccountView>;
/** A sign-in that goes on in the person's browser. */
export type SignInStart = { id: string; url: string };
export type SignInState = { state: 'waiting' } | { state: 'done'; fileId?: string; account?: string } | { state: 'failed'; reason: string };
/** One row of the list: a folder, or a file that Report Studio opens. `online`: a file without an Office form of its own. */
export type AccountFile = { id: string; name: string; kind: OriginalKind | 'folder'; changedAt?: number; changedBy?: string; online?: boolean; canEdit?: boolean };
export type AccountFiles = { files: AccountFile[]; next?: string };
/** The code of an error that a new sign-in puts right. */
export const SIGN_IN_ERROR = 'sign_in';
