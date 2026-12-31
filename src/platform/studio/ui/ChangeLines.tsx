import { lineChanges } from '../shared/lineChanges';

/** One returning change, line by line (styles in studioChrome.css): shared lines plain, removed lines struck through,
 * added lines underlined. Used by the Document and Deck returning-file reviews. */
export function ChangeLines({ before, after }: { before?: string; after?: string }) {
  const lines = lineChanges(before ?? '', after ?? '');
  if (!lines.length) return null;
  return (
    <div className="ge-studio-change-lines">
      {lines.map((line, index) => (
        <div key={index} className="ge-studio-change-line" data-kind={line.kind}>
          {line.kind === 'removed' ? <del>{line.text}</del> : line.kind === 'added' ? <ins>{line.text}</ins> : line.text}
        </div>
      ))}
    </div>
  );
}
