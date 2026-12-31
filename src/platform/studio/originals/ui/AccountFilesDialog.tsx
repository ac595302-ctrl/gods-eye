import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, FileText, Folder, Presentation, Search, Table2 } from 'lucide-react';
import { StudioDialog } from '../../ui/StudioDialog';
import { AccountProblem, listAccountFiles, openAccountFile, readAccounts, showPage, signInTo, signOutOf } from '../client/accountClient';
import { ACCOUNT_NAMES, SIGN_IN_ERROR, type AccountFile, type AccountProvider, type AccountViews } from '../shared/accountContract';
import '../../ui/studioChrome.css';
import './accountFiles.css';

/** Opens a file from Google Drive or OneDrive (22 Dec 2026). The sign-in and, for Google, the choice of the file happen in
 * the person's own browser. The list is read when it is on screen and goes with the dialog. */
const ICONS = { folder: Folder, document: FileText, sheet: Table2, deck: Presentation } as const;
const SAYS: Record<AccountProvider, { text: string; button: string; keys: string }> = {
  google: { text: 'You choose the files on Google’s page, in your browser. This app can open and save those files only. It cannot see the rest of your Drive.', button: 'Choose a file at Google', keys: 'Google asks each app for its own ID, one time. Add the Google client ID and secret in the connection keys.' },
  microsoft: { text: 'Microsoft has no permission for single files. When you sign in, this app may read and change every file in your OneDrive. It opens only the folders that you open here and the files that you choose.', button: 'Sign in to OneDrive', keys: 'Microsoft asks each app for its own ID, one time. Add the Microsoft client ID in the connection keys.' },
};
const day = (at: number) => new Date(at).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' });
const LAST = 'ge.account-files.last';
const lastUsed = (): AccountProvider => { try { return localStorage.getItem(LAST) === 'microsoft' ? 'microsoft' : 'google'; } catch { return 'google'; } };

export default function AccountFilesDialog({ onClose, onOpen, onKeys }: { onClose(): void; onOpen(file: File): void; onKeys(): void }) {
  const [provider, setProvider] = useState(lastUsed), [views, setViews] = useState<AccountViews | null>(null);
  const [folders, setFolders] = useState<Array<{ id: string; name: string }>>([]), [find, setFind] = useState('');
  const [list, setList] = useState<{ files: AccountFile[]; next?: string } | null>(null), [problem, setProblem] = useState<AccountProblem | null>(null);
  const [waiting, setWaiting] = useState<string | null>(null), [opening, setOpening] = useState<string | null>(null);
  /** What runs now; another press, another account or closing the dialog stops it. */
  const work = useRef<AbortController | null>(null), fileFirst = useRef(false);
  const start = useCallback(() => { work.current?.abort(); work.current = new AbortController(); return work.current.signal; }, []);
  useEffect(() => () => work.current?.abort(), []);
  const failed = useCallback((error: unknown, signal: AbortSignal) => { if (!signal.aborted) setProblem(error instanceof AccountProblem ? error : new AccountProblem('The app’s server did not answer. Try again.')); }, []);
  useEffect(() => { const run = new AbortController(); readAccounts(run.signal).then(setViews, error => failed(error, run.signal)); return () => run.abort(); }, [failed]);

  const view = views?.[provider], connected = view?.connected === true, folder = folders[folders.length - 1]?.id;
  const read = useCallback(async (more?: { files: AccountFile[]; next: string }) => {
    const signal = start(); setProblem(null);
    if (!more) setList(null);
    try { const page = await listAccountFiles(provider, more ? { next: more.next } : { folder, find }, signal); if (!signal.aborted) setList({ files: [...(more?.files ?? []), ...page.files], next: page.next }); }
    catch (error) { failed(error, signal); }
  }, [failed, find, folder, provider, start]);
  // Typing waits a moment before the account is asked. A file that was chosen at the account opens first: reading the list
  // would stop it.
  useEffect(() => { if (!connected || fileFirst.current) return; const timer = setTimeout(() => void read(), find ? 350 : 0); return () => clearTimeout(timer); }, [connected, find, read]);

  const choose = (next: AccountProvider) => { if (next === provider) return; work.current?.abort(); try { localStorage.setItem(LAST, next); } catch { /* the next opening starts with Google */ } setProvider(next); setFolders([]); setFind(''); setList(null); setProblem(null); setWaiting(null); };
  const openFile = async (id: string, name: string) => {
    const signal = start(); setProblem(null); setOpening(name);
    try { const file = await openAccountFile(provider, id, signal); if (!signal.aborted) onOpen(file); }
    catch (error) { failed(error, signal); if (!signal.aborted) setOpening(null); }
    finally { fileFirst.current = false; }
  };
  const signIn = async () => {
    const signal = start(), of = provider; setProblem(null); setWaiting('');
    try {
      const done = await signInTo(of, signal, setWaiting);
      setWaiting(null);
      const next = await readAccounts(signal); fileFirst.current = Boolean(done.fileId); setViews(next);
      if (done.fileId) await openFile(done.fileId, 'the file'); else if (connected) void read();
    } catch (error) { failed(error, signal); if (!signal.aborted) setWaiting(null); }
  };
  const signOut = async () => { const signal = start(); setProblem(null); try { const after = await signOutOf(provider); setViews(current => current && { ...current, [provider]: after }); setList(null); setFolders([]); setFind(''); } catch (error) { failed(error, signal); } };
  const stop = () => { work.current?.abort(); setWaiting(null); setOpening(null); if (connected && !list) void read(); };

  const says = SAYS[provider];
  return (
    <StudioDialog title="Open from an account" className="ge-account-dialog" busy={opening !== null} onClose={onClose}>
      <div className="ge-tabs ge-account-tabs" role="tablist" aria-label="Account">
        {(['google', 'microsoft'] as const).map(id => <button key={id} type="button" role="tab" className="ge-tab" aria-selected={provider === id} disabled={opening !== null} onClick={() => choose(id)}>{ACCOUNT_NAMES[id]}</button>)}
      </div>
      <div className="ge-sheet-dialog-body ge-account-body">
        {opening !== null ? <p className="ge-sheet-dialog-hint" role="status">Opening {opening}</p>
          : waiting !== null ? <>
              <p className="ge-sheet-dialog-hint" role="status">Go on in your browser. When you are done there, this goes on by itself.</p>
              <div className="ge-account-actions">{waiting && <button type="button" className="ge-btn ge-btn-small" onClick={() => showPage(waiting)}>Open the page again</button>}<button type="button" className="ge-btn ge-btn-small" onClick={stop}>Stop waiting</button></div>
            </>
          : !view ? !problem && <p className="ge-sheet-dialog-hint" role="status">Looking at your accounts</p>
          : !view.ready ? <>
              <p className="ge-sheet-dialog-hint">{says.keys} External Apps, Connections shows each step.</p>
              <div className="ge-account-actions"><button type="button" className="ge-btn ge-btn-small ge-btn-primary" onClick={onKeys}>Open connection keys</button></div>
            </>
          : !connected ? <>
              <p className="ge-sheet-dialog-hint">{says.text}</p>
              <div className="ge-account-actions"><button type="button" className="ge-btn ge-btn-small ge-btn-primary" data-first onClick={() => void signIn()}>{says.button}</button></div>
            </>
          : <>
              <div className="ge-account-bar">
                {folders.length > 0 && !find && <button type="button" className="ge-btn ge-btn-small" onClick={() => setFolders(current => current.slice(0, -1))}><ArrowLeft size={14} aria-hidden="true" />{folders.length > 1 ? folders[folders.length - 2].name : 'OneDrive'}</button>}
                <label className="ge-account-find"><Search size={14} aria-hidden="true" /><input className="ge-studio-field" type="search" value={find} maxLength={120} autoComplete="off" spellCheck={false} aria-label={`Find a file in ${ACCOUNT_NAMES[provider]}`} placeholder={provider === 'google' ? 'Find in the files you chose' : 'Find in OneDrive'} onChange={event => setFind(event.target.value)} /></label>
              </div>
              {list ? list.files.length ? <ul className="ge-account-files" aria-label={folders.length && !find ? folders[folders.length - 1].name : 'Files'}>
                {list.files.map(file => { const Icon = ICONS[file.kind]; return <li key={file.id}><button type="button" onClick={() => { if (file.kind === 'folder') { setFind(''); setFolders(current => [...current, { id: file.id, name: file.name }]); } else void openFile(file.id, file.name); }}>
                  <Icon size={16} strokeWidth={1.7} aria-hidden="true" /><span><strong>{file.name}</strong>{(file.changedAt || file.canEdit === false) && file.kind !== 'folder' && <small>{[file.changedAt && `Changed ${day(file.changedAt)}${file.changedBy ? ` by ${file.changedBy}` : ''}`, file.canEdit === false && 'You can read it, not change it'].filter(Boolean).join('. ')}</small>}</span>
                </button></li>; })}
                {list.next && <li><button type="button" className="ge-account-more" onClick={() => void read({ files: list.files, next: list.next! })}>Show more</button></li>}
              </ul> : <p className="ge-sheet-dialog-hint">{find ? 'No document, sheet or deck has that name.' : provider === 'google' ? 'You did not choose a file yet.' : 'There is no document, sheet or deck in this folder.'}</p>
                : !problem && <p className="ge-sheet-dialog-hint" role="status">Reading the list</p>}
            </>}
        {problem && waiting === null && opening === null && <div className="ge-account-problem"><p role="alert">{problem.message}</p>{view?.ready && problem.code !== 'not_set_up' && (problem.code === SIGN_IN_ERROR ? <button type="button" className="ge-btn ge-btn-small" onClick={() => void signIn()}>Sign in again</button> : connected && !list && <button type="button" className="ge-btn ge-btn-small" onClick={() => void read()}>Try again</button>)}</div>}
      </div>
      {connected && waiting === null && opening === null && <div className="ge-sheet-filter-foot ge-account-foot">
        <span>{view.account ? `Signed in as ${view.account}` : 'Signed in'}</span>
        <button type="button" className="ge-sheet-filter-button" onClick={() => void signOut()}>Sign out</button>
        {provider === 'google' && <button type="button" className="ge-sheet-filter-button is-primary" onClick={() => void signIn()}>Choose at Google</button>}
      </div>}
    </StudioDialog>
  );
}
