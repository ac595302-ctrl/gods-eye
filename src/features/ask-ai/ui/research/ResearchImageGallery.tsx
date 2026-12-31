import { useEffect, useState } from 'react';
import ResearchInlineImage from './ResearchInlineImage';
import { generatedImageUrl } from '../../../../shared/generatedImageUrl';

export type GalleryPicture = { url: string; alt: string; credit?: { title: string; url: string } };
const source = (url: string) => generatedImageUrl(url) || `/api/connectors/research/image?url=${encodeURIComponent(url)}`;

/** Several pictures in a row of an answer are one gallery: the chosen picture large, the others beside it, each with its
 * own caption and source (owner, 30 Nov 2026: answers with lots of media). One picture stays an ordinary figure. */
export default function ResearchImageGallery({ pictures, automatic = true }: { pictures: GalleryPicture[]; automatic?: boolean }) {
  const [chosen, setChosen] = useState(0), [failed, setFailed] = useState<ReadonlySet<string>>(new Set()), [enabled, setEnabled] = useState(automatic);
  const identity = pictures.map(picture => picture.url).join(' ');
  useEffect(() => { setChosen(0); setFailed(new Set()); }, [identity]);
  const shown = pictures.filter(picture => !failed.has(picture.url));
  // Pictures the source no longer serves keep their own retry.
  const broken = pictures.filter(picture => failed.has(picture.url));
  const hero = shown[Math.min(chosen, Math.max(0, shown.length - 1))];
  if (!enabled) return <section className="research-gallery is-off" aria-label="Pictures"><button type="button" onClick={() => setEnabled(true)}>Show {pictures.length} pictures</button></section>;
  const drop = (url: string) => setFailed(current => new Set([...current, url]));
  return <>
    {hero && <section className="research-gallery" aria-label={`${shown.length} pictures`} data-count={Math.min(9, shown.length)}>
      <figure className="research-gallery-hero">
        <img key={hero.url} src={source(hero.url)} alt={hero.alt} loading="lazy" decoding="async" referrerPolicy="same-origin" onError={() => drop(hero.url)}/>
        <figcaption><strong>{hero.credit?.title || hero.alt}</strong>{hero.credit && hero.alt && <span>{hero.alt}</span>}
          <span className="research-gallery-links">{hero.credit && <a href={hero.credit.url} target="_blank" rel="noopener noreferrer nofollow" referrerPolicy="no-referrer">Source</a>}{!generatedImageUrl(hero.url) && <a href={hero.url} target="_blank" rel="noopener noreferrer nofollow" referrerPolicy="no-referrer">Open original image</a>}</span></figcaption>
      </figure>
      {shown.length > 1 && <ul className="research-gallery-grid">{shown.map((picture, index) => <li key={picture.url} hidden={picture === hero}>
        <button type="button" aria-label={`Show ${picture.credit?.title || picture.alt || 'picture'}`} onClick={() => setChosen(index)}>
          <img src={source(picture.url)} alt="" loading="lazy" decoding="async" referrerPolicy="same-origin" onError={() => drop(picture.url)}/>
          <span>{picture.credit?.title || picture.alt}</span>
        </button></li>)}</ul>}
    </section>}
    {broken.map(picture => <ResearchInlineImage key={picture.url} url={picture.url} alt={picture.alt} source={picture.credit}/>)}
  </>;
}
