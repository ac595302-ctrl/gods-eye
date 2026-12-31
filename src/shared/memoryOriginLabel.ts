/** Readable names for a retained source's origin app. Provenance only: not a separate store. */
const LABELS:Record<string,string>={'global-feed':'Global Feed','world-map':'World Map','world-map-views':'World Map saved views','neural-map':'Neural Map','node-scenes':'Neural Map constructs','neural-map-timelapses':'Neural Map timelapses','neural-map-tabs':'Neural Map tabs','files':'Unified Files','research':'Research','analytics':'Analytics','intel-search':'Intel Search','intel-search-history':'Earlier Intel Search chats','flash-wire':'Flash Wire','alco':'Stock Desk','alco-market':'Stock Desk','stock-desk':'Stock Desk','stock-desk-lists':'Stock Desk lists','strategy-experiments':'Stock Desk strategy runs','notepad':'Notepad','echo':'Echo Memos','dossier':'Report Studio','report-studio':'Report Studio','automation-artifacts':'Automation','mission-control':'Mission Control',lens:'Lens','lens-findings':'Lens','biometric-scan':'Biometric Scan (earlier)','external-apps':'External Apps','notifications':'Notifications','command-center-news':'Command Center','secure-reader':'Article Reader','article-reader':'Article Reader','feed-saved-articles':'Global Feed saved articles',
 // Parts of a feature (adapter sources), so Settings › Memory and the map filter name them in plain words (F-175).
 articles:'Articles','reader-intel':'Article Reader analysis',news:'News records','alco-asset-packets':'Stock Desk asset snapshots',
 'alco-terminal-packets':'Stock Desk market packets','stock-valuations':'Stock Desk valuations','alco-v4-agent-memory':'Stock Desk agent notes',
 'world-computed-layers':'World Map computed layers','live-datasets':'Live datasets','osint-mapping-layer':'Neural Map OSINT layer','dossier-inbox':'Report Studio inbox',
 'unified-memory':'Library records','world-memory-ssd':'Library drive store','notepad-notes':'Notepad','connector-evidence':'External Apps evidence',
 'gmail-secure-reader':'Mail in Article Reader','echo-memos':'Echo Memos',reports:'Report Studio',tools:'Tactical Tools',biometric:'Biometric Scan (earlier)',
 timeline:'Timeline',database:'Entity Catalog',predictions:'Predictions'};
export function memoryOriginLabel(app:string){
 const [base,detail]=app.split(':');
 const label=LABELS[base]||base.replace(/[-_]+/g,' ').replace(/^./,letter=>letter.toUpperCase());
 return detail?label+' · '+detail.charAt(0)+detail.slice(1).toLowerCase():label;
}
