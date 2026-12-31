/** Pictures that follow one another in an answer, each with the link line a model often writes under it ("Centaurus A ·
 * NASA Science"). Prose, a heading or a list between two pictures ends the run. Pure text. */
export type AnswerPicture = { url: string; alt: string; credit?: { title: string; url: string } };
const PICTURE = /^\s*!\[([^\]\n]{0,300})\]\(([^\s<>)]{1,4000})\)\s*$/;
/** A line that is only one link, plain or in emphasis. */
const CREDIT = /^\s*[*_]{0,2}\[([^\]\n]{1,300})\]\(([^\s<>]{1,4000})\)[*_]{0,2}\s*$/;
/** "[NASA Science](…)" directly under a picture says whose picture it is: it stays with the picture. */
export const isPictureCredit = (line: string, above: string | undefined) => CREDIT.test(line) && PICTURE.test(above || '');
export function answerPictureRun(lines: readonly string[], start: number): { pictures: AnswerPicture[]; end: number } | null {
  if (!PICTURE.test(lines[start] || '')) return null;
  const pictures: AnswerPicture[] = [];
  let index = start, end = start;
  while (index < lines.length) {
    const line = lines[index];
    if (!line.trim()) { index++; continue; }
    const picture = PICTURE.exec(line);
    if (picture) { pictures.push({ alt: picture[1].trim(), url: picture[2] }); end = ++index; continue; }
    const credit = CREDIT.exec(line), last = pictures[pictures.length - 1];
    if (credit && last && !last.credit) { last.credit = { title: credit[1].trim(), url: credit[2] }; end = ++index; continue; }
    break;
  }
  return pictures.length ? { pictures, end } : null;
}
