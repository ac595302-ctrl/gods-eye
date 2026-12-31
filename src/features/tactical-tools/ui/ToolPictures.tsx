import type { ReactNode } from 'react';
import type { InvestigatePane } from './investigate/tools';

/**
 * Small pictures of what a person gets (22 Dec 2026). Each has the shape of its real result. The words in them are public
 * facts of the app's own examples (example.com, 8.8.8.8, Deutsche Bahn) or of the person's saved records; a quiet line
 * stands where there is none. No name, date or amount is made up. In a low or narrow card a picture shows fewer lines, each
 * whole (tacticalTools.css).
 */
export const Lines = ({ widths }: { widths: number[] }) => <span className="tool-lines">{widths.map((width, index) => <i key={index} style={{ width: `${width}%` }} />)}</span>;
const SPOTS = [[17, 18], [83, 18], [17, 82], [83, 82]] as const;
/** One thing in the middle and what it is joined to. */
export const JoinedPicture = ({ middle, around }: { middle: ReactNode; around: ReactNode[] }) => (
  <div className="tool-pic-joined">
    <svg viewBox="0 0 100 100" preserveAspectRatio="none">{SPOTS.slice(0, around.length).map(([x, y]) => <path key={`${x}-${y}`} d={`M${50 + (x - 50) * 0.45} ${50 + (y - 50) * 0.45} ${50 + (x - 50) * 0.72} ${50 + (y - 50) * 0.72}`} vectorEffect="non-scaling-stroke" />)}</svg>
    <strong>{middle}</strong>
    {around.map((name, index) => <span key={index} style={{ left: `${SPOTS[index][0]}%`, top: `${SPOTS[index][1]}%` }}>{name}</span>)}
  </div>
);
const Sheet = ({ title, rows }: { title: string; rows: Array<[string, string]> }) => (
  <div className="tool-pic-sheet"><strong>{title}</strong><dl>{rows.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl></div>
);

const PICTURES: Record<InvestigatePane, ReactNode> = {
  domain: <Sheet title="example.com" rows={[['Registered', '14 Aug 1995'], ['Through', 'IANA'], ['Its mail', 'Takes none']]} />,
  host: <Sheet title="8.8.8.8" rows={[['Held by', 'Google'], ['Port 53', 'Internet names'], ['Port 443', 'Secure web']]} />,
  history: (
    <div className="tool-pic-pages">
      <div><Lines widths={[46, 90, 82, 88, 70, 34]} /></div>
      <div><Lines widths={[46, 90]} /><span className="tool-pic-changed"><Lines widths={[94, 66]} /></span><Lines widths={[88, 34]} /></div>
    </div>
  ),
  username: <JoinedPicture middle="@example" around={['GitHub', 'Reddit', 'Steam', 'Flickr']} />,
  company: <div className="tool-pic-tree"><strong>Deutsche Bahn AG</strong><ul><li>DB Regio</li><li>DB Cargo</li><li>DB Fernverkehr</li></ul></div>,
  spending: (
    // Columns in even, quiet steps: the form of the answer, not the numbers of anyone.
    <svg className="tool-pic-columns" viewBox="0 0 300 100" fill="none"><path className="low" d="M30 92h240" />{[34, 48, 41, 60, 52, 70].map((tall, index) => <rect key={index} x={48 + index * 36} y={90 - tall} width="22" height={tall} rx="4" />)}</svg>
  ),
  nonprofit: <Sheet title="American National Red Cross" rows={[['Field', 'Human services'], ['Tax status', '501(c)(3)'], ['Since', '1938']]} />,
  aircraft: <Sheet title="N806NA" rows={[['Type', 'Lockheed ER-2S'], ['Held by', 'NASA'], ['Country', 'United States']]} />,
  flaw: <Sheet title="CVE-2021-44228" rows={[['Severity', '10 of 10'], ['In attacks', 'Yes'], ['Published', '10 Dec 2021']]} />,
  wallet: (
    <svg className="tool-pic-flow" viewBox="0 0 300 100" fill="none">
      <path strokeWidth="13" d="M22 20C90 20 84 46 138 46" /><path strokeWidth="7" d="M22 52h116" /><path strokeWidth="3" d="M22 82C90 82 84 57 138 57" />
      <path strokeWidth="9" d="M162 47c54 0 48-19 116-19" /><path strokeWidth="5" d="M162 57c54 0 48 19 116 19" />
      <rect x="134" y="33" width="32" height="36" rx="9" />
    </svg>
  ),
  mail: <ol className="tool-pic-path"><li>Sender</li><li>Server</li><li>You</li></ol>,
  shadow: (
    // The ray from the sun over the top of the post ends where the shadow of the post ends.
    <svg className="tool-pic-sun" viewBox="0 0 300 100" preserveAspectRatio="xMidYMax meet" fill="none">
      <path className="low" d="M46 90C58 4 242 4 254 90" strokeDasharray="3 6" />
      <path className="low" d="M108 90 219.500 41.200" /><path d="M16 90h268" /><path className="shade" d="M172 90h-64" /><path className="post" d="M172 90V62" /><circle cx="219.500" cy="41.200" r="9" />
    </svg>
  ),
  directory: <ul className="tool-pic-words">{['Archives', 'Maps', 'Ships', 'Aircraft', 'Documents', 'Images', 'Phone numbers', 'Domains'].map(word => <li key={word}>{word}</li>)}</ul>,
};
export default function ToolPicture({ tool }: { tool: InvestigatePane }) {
  return <div className="tool-pic" data-tool={tool} aria-hidden="true">{PICTURES[tool]}</div>;
}
