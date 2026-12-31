/** What the publisher answered when its article page was asked for, in one plain sentence (22 Dec 2026, owner: "every
 * article always works"). A page that cannot be read says which of the known reasons it is and what to do next; an answer
 * without a known reason stays the general preview sentence. Only the answer itself is used, never a guess. */
const ORIGINAL = 'Open Source to read it on the publisher’s site.';
const ROBOT_CHECK = /verify (?:that )?you are (?:a )?human|are you a (?:human|robot)|checking (?:if the site connection is secure|your browser)|just a moment\.\.\.|captcha-delivery|px-captcha|cf-chl-|\/cdn-cgi\/challenge-platform\/|_Incapsula_Resource|enable javascript and cookies to continue/i;

export function publisherAnswerReason(answer: { status?: number; failed?: boolean; refused?: boolean; html?: string }): string | null {
  const { status = 0, failed, refused, html = '' } = answer;
  if (status === 402) return `This publisher asks other programs to pay for its articles. ${ORIGINAL}`;
  if (status === 401) return `The publisher asks for an account before it shows this article. ${ORIGINAL}`;
  if (status === 451) return `The publisher does not show this article in your region. ${ORIGINAL}`;
  if (status === 429) return `The publisher asked for fewer requests. Try again in some minutes, or open Source.`;
  if (status === 403 || (status < 400 && ROBOT_CHECK.test(html.slice(0, 60_000)))) return `The publisher shows this article only in a browser. ${ORIGINAL}`;
  if (status === 404 || status === 410) return 'The publisher removed this article or changed its address. Open Source to look for it on the publisher’s site.';
  if (status >= 500) return 'The publisher’s site has a problem now. Try again in some minutes, or open Source.';
  if (refused) return `The publisher’s site did not accept the connection. ${ORIGINAL}`;
  if (failed) return 'The publisher’s site did not answer in time. Try again, or open Source.';
  return null;
}

/** The publisher itself said no: asking for the same page again would only repeat the refusal. */
export const publisherRefused = (status: unknown) => [401, 402, 403, 404, 410, 429, 451].includes(Number(status));
