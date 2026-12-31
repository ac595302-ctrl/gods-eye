/** Another site's page without its advertisements, and an article without the site around it (owner, 23 Dec 2026: "Ads like
 * this and headers like this are problematic and potentially NSFW. Please find a way to NEVER see these").
 *
 * Three steps, so that one gap never shows an advertisement:
 * 1. Requests: advertising servers get no request, and a frame of another site loads only when it is a known kind (a video
 *    player, an embedded post, a chart, a robot check, a consent question, a subscriber sign-in).
 * 2. Places: the usual places of advertisements are never drawn.
 * 3. The article: only its headline, picture, by-line and text are drawn. All else on the page is left out by default,
 *    also what no list knows. The app shows the page after this step.
 *
 * A question to the reader (a consent page, a robot check) and a publisher's subscriber notice stay: they are not for the
 * app to answer or to take away. Nothing is unlocked: a text that the publisher keeps back stays kept back. */
const names = text => text.trim().split(/\s+/).join('|').replace(/\./g, '\\.');
/** Advertising auctions, cookie matching and trackers. Never a publisher's own scripts, its sign-in, its subscriber rules or a robot check. */
const AUCTIONS = new RegExp(`(^|\\.)(${names(`adnxs adsrvr rubiconproject pubmatic openx casalemedia indexww criteo taboola outbrain amazon-adsystem 3lift sharethrough
 smartadserver sovrn lijit teads yieldmo gumgum bidswitch 1rx rlcdn agkn demdex bluekai krxd scorecardresearch quantserve moatads doubleverify adsafeprotected hotjar
 mouseflow fullstory id5-sync crwdcntrl tapad mathtag contextweb sonobi kargo vidazoo exco-pb primis connatix aniview seedtag ogury loopme 33across adform adkernel
 smaato unrulymedia undertone nativo revcontent mgid zergnet serving-sys flashtalking insurads browsi btloader confiant-integrations zeotap onetag-sys
 minutemedia-prebid hadronid ntv adthrive mediavine bounceexchange`)})\\.(com|net|org|io|co|tv|tech|media|me)$|(^|\\.)(${names('media.net ex.co rtk.io clean.gg ads.yahoo.com ybp.yahoo.com')})$`, 'i');
/** Servers of the advertisements themselves, with the networks that carry adult and "miracle cure" ones. */
const SERVERS = new RegExp(`(^|\\.)(${names(`googlesyndication.com doubleclick.net imasdk.googleapis.com googletagservices.com googleadservices.com 2mdn.net adsafeprotected.com an.facebook.com ads-twitter.com
 ads.linkedin.com bat.bing.com adzerk.net buysellads.com buysellads.net carbonads.com carbonads.net propellerads.com popads.net popcash.net adsterra.com exoclick.com exosrv.com
 trafficjunky.net trafficjunky.com juicyads.com trafficstars.com tsyndicate.com clickadu.com hilltopads.net hilltopads.com monetag.com revenuehits.com infolinks.com vdo.ai
 postrelease.com dianomi.com plista.com ligatus.com engageya.com jubnaadserve.com speakol.com adpushup.com ezoic.net ezojs.com setupad.net snigelweb.com venatusmedia.com
 publift.com pub.network freestar.com freestar.io playwire.com intergient.com aditude.io an.yandex.ru yandexadexchange.net adfox.ru ad.mail.ru adocean.pl improvedigital.com
 yieldlab.net adition.com stroeerdigitalgroup.de adscale.de adhese.com adskeeper.com adskeeper.co.uk adnow.com content-ad.net popin.cc logly.co.jp steepto.com dable.io
 relap.io lentainform.com adblade.com adroll.com steelhousemedia.com powerlinks.com triplelift.com lockerdome.com lockerdomecdn.com zemanta.com ampproject.net
 cpx.to cpmstar.com adtelligent.com richaudience.com adyoulike.com omnitagjs.com smilewanted.com missena.io themoneytizer.com sunmedia.tv adman.gr phoenix-widget.com
 grv.media projectagora.com projectagoraservices.com projectagora.net adman.gg admanmedia.com ad-score.com ad.gt adlooxtracking.com adtrafficquality.google`)})$|^adservice\\.google\\.|^pagead\\d*\\.`, 'i');
/** A server of another site that names itself so. */
const NAMED = /(^|\.)(ads?|adserver|adserv|adsrv|adx|adv|advert(s|ising|isement)?|banners?|pagead|sponsored)\d*\./i;
const PATHS = /[/_.-](adsbygoogle|adserver|pagead|prebid[\w.-]*\.js|gpt\.js|sponsored-?ads?|banner-?ads?|advertisements?)([/_.?-]|$)/i;
/** The kinds of frame that another site may put on the page. */
const FRAMES = new RegExp(`(^|\\.)(${names(`youtube.com youtube-nocookie.com vimeo.com dailymotion.com brightcove.net brightcove.com jwplayer.com jwplatform.com jwpcdn.com kaltura.com streamable.com
 twitter.com x.com instagram.com tiktok.com facebook.com bsky.app threads.net reddit.com redditmedia.com spotify.com soundcloud.com podcasts.apple.com acast.com megaphone.fm omny.fm
 simplecast.com art19.com buzzsprout.com datawrapper.de dwcdn.net flourish.studio infogram.com documentcloud.org arcgis.com tableau.com scribd.com openstreetmap.org genially.com
 captcha-delivery.com hcaptcha.com recaptcha.net challenges.cloudflare.com arkoselabs.com perimeterx.net px-cloud.net px-cdn.net geetest.com
 tinypass.com piano.io poool.fr zephr.com blueconic.net pelcro.com leaky-paywall.com stripe.com paypal.com
 privacy-mgmt.com sp-prod.net consensu.org consentmanager.net onetrust.com cookielaw.org cookiebot.com didomi.io trustarc.com trustcommander.net usercentrics.eu sourcepoint.com fundingchoicesmessages.google.com`)})$`, 'i');
/** Is this request for an advertisement? `site` is the site of the page that asks. */
function advertRequest({ host, path = '', type, site, siteOf, allFrames = false }) {
  if (type === 'mainFrame' || !host) return false;
  if (AUCTIONS.test(host) || SERVERS.test(host)) return true;
  const other = Boolean(site) && siteOf(host) !== site;
  if (!other) return false;
  if (NAMED.test(host) || PATHS.test(path)) return true;
  return type === 'subFrame' && !allFrames && !FRAMES.test(host) && !(host === 'www.google.com' && /^\/(recaptcha|maps)\//.test(path));
}

const LEFT_OUT = 'data-reader-left-out';
/** The browser itself applies this sheet (as the reader's own), so a page's style cannot win over it. */
const SHEET = `[${LEFT_OUT}]{display:none!important}
ins.adsbygoogle,stn-player,[data-minutemedia-viewport],[id^="google_ads"],[id^="div-gpt-ad"],[id^="gpt-ad"],[data-google-query-id],[data-ad-slot],[data-ad-unit],[data-ad-client],[data-adunit],[data-native-ad],[data-freestar-ad],[data-ez-name],
[id^="taboola"],[class^="taboola"],.trc_related_container,.OUTBRAIN,[id^="outbrain"],[data-widget-id^="AR_"],[id^="rc-widget"],[id^="mgid"],[id^="M"][id*="ScriptRootC"],.ad-slot,.ad-container,.ad-wrapper,.ad-unit,.ad-banner,.advertisement,.adsbox,.dfp-ad,.GoogleActiveViewElement,
[aria-label="Advertisement"],[aria-label="Advertisements"],[aria-label="Sponsored"],[title="Advertisement"],[title="3rd party ad content"],a[href*="doubleclick.net"],a[href*="googleadservices.com"],a[href*="taboola.com"],a[href*="outbrain.com"]{display:none!important}
html{scrollbar-width:none!important}`;
/** Advertisements between a search site's own results. */
const RESULTS_SHEET = `#tads,#tadsb,#bottomads,#taw .commercial-unit-desktop-top,.commercial-unit-desktop-top,.commercial-unit-desktop-rhs,[data-text-ad],[data-pla],[aria-label="Ads"],[aria-label="Sponsored"],.b_ad,.b_adTop,.b_adBottom,#b_pole .b_ad,.adsMvCarousel,.serp-adv,.serp-adv-item,[class*="AdvRsya"],[class*="AdvMast"],[class*="Direct-"],[data-ad-slot],ins.adsbygoogle{display:none!important}`;

/** Runs in the page, apart from the page's own scripts. It must stand alone: it is sent as text. `whole` shows the site
 * around the article (its menu and its sign-in), still without advertisements. */
function tidy({ mark, frames, whole }) {
  const FRAME = new RegExp(frames, 'i'), doc = document, held = window.__quietPage ||= { whole: false, body: null, title: null, bars: false, timer: 0, watch: null };
  held.whole = whole;
  const AD = new Set('ad ads adslot adslots adunit adunits adbox adwrap adwrapper adcontainer adbanner adblock adzone adspot adhesion advert adverts advertisement advertisements advertising advertorial adsbygoogle sponsored sponsor sponsors dfp gpt taboola outbrain teads revcontent mgid zergnet nativo dianomi publicidad publicidade publicite pubs anzeige anzeigen werbung reklama reklam reklame annonse annonser реклама'.split(' '));
  const AROUND = new Set('related recommended recommendations recommendation recirc recirculation newsletter newsletters signup promo promos promotion trending popular mostread mostpopular share sharing shares sharebar sharetools social socials toolbar comments commenting comment sidebar rail breadcrumb breadcrumbs nav navigation navbar menu masthead topbar carousel readmore readnext upnext morestories'.split(' '));
  const WALL = /paywall|pay-wall|regwall|reg-wall|registration-?wall|subscri\w*-?(wall|gate|offer|prompt|message)|piano|tinypass|\btp-|barrier|poool|zephr|meter(ed)?-/i;
  const ASKS = /consent|cookie|gdpr|onetrust|didomi|sp_message|\bcmp|qc-cmp|truste|usercentrics|captcha|challenge|px-/i;
  const LABEL = /^(advertisement|advertisements|advertising|advert|ad|ads|sponsored|sponsored content|paid content|promoted|publicidad|publicidade|publicité|anzeige|werbung|reklama|реклама|annonse|(article|story) continues (below|after)( (this|the))?( ad(vertisement)?)?|advertisement[\s-–—]+scroll to continue|this advertisement has not loaded yet.*)$/i;
  /** The heading of a box that leads away from the story. */
  const AWAY = /^(recommended( for you| stories| videos| reading)?|related( articles| stories| content| news| topics| coverage| posts)?|you (may|might) (also )?(like|enjoy|be interested in)|trending( now| stories)?|most (read|popular|viewed|commented)|popular( now| stories)?|more (from|on|stories|news|in|like)\b.{0,40}|read (next|also)|also read|up next|latest( news| stories)|editor[’']?s[’']? picks|top stories|(around|from) the web|newsletters?|(sign up|subscribe) (for|to) .{2,60}|stay informed\b.{0,60}|comments?( ?[-–(] ?\d+\)?)?|follow us\b.{0,30}|want more .{2,40}\?)$/i;
  const called = el => `${el.id || ''} ${typeof el.className === 'string' ? el.className : ''} ${el.getAttribute('data-testid') || ''} ${el.getAttribute('data-component') || ''} ${el.getAttribute('data-module') || ''}`;
  const words = el => called(el).replace(/([a-z\d])([A-Z])/g, '$1 $2').toLowerCase().split(/[^\p{L}]+/u);
  const has = (el, set) => words(el).some(word => set.has(word));
  const shown = el => !el.checkVisibility || el.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  const length = el => (el.textContent || '').trim().length;
  const leave = (el, why) => { if (el.getAttribute(mark) !== why) el.setAttribute(mark, why); };
  const bring = el => { if (el.getAttribute(mark) === 'around') el.removeAttribute(mark); };
  const NOT_DRAWN = /^(SCRIPT|STYLE|LINK|META|TEMPLATE|NOSCRIPT|BR|HR)$/;

  /** The paragraphs of the story, and the smallest part of the page that holds nearly all of them. */
  const findBody = () => {
    const facts = doc.querySelector('meta[property="og:type"][content*="article" i],[itemprop="articleBody"],meta[property^="article:"],article') || /"@type"\s*:\s*\[?\s*"[^"]*(Article|Posting)"/.test([...doc.querySelectorAll('script[type="application/ld+json"]')].map(item => item.textContent).join(' '));
    const own = doc.querySelector('[itemprop="articleBody"]'); if (own && length(own) > 400) return own;
    const size = new Map(), lines = [...doc.querySelectorAll('p')].filter(p => length(p) > 60 && !p.closest('aside,nav,footer,dialog,[role="dialog"],[role="contentinfo"],[aria-modal="true"]'));
    let total = 0;
    for (const p of lines) { const n = length(p); total += n; const parent = p.parentElement; if (!parent) continue; size.set(parent, (size.get(parent) || 0) + n); if (parent.parentElement) size.set(parent.parentElement, (size.get(parent.parentElement) || 0) + n * 0.6); }
    if (total < (facts ? 140 : 1_800)) return null;
    let best = [...size].sort((a, b) => b[1] - a[1])[0]?.[0]; if (!best || best === doc.body) return null;
    const region = best.closest('article') || best.closest('main,[role="main"]') || doc.body, inside = node => lines.reduce((sum, p) => sum + (node.contains(p) ? length(p) : 0), 0), all = inside(region);
    while (best !== region && best.parentElement && inside(best) < all * 0.75) best = best.parentElement;
    return best === doc.body ? null : best;
  };
  const findTitle = body => {
    const all = [...doc.querySelectorAll('h1')].filter(h => length(h) > 8), before = all.filter(h => body.contains(h) || h.compareDocumentPosition(body) & Node.DOCUMENT_POSITION_FOLLOWING);
    const name = (doc.querySelector('meta[property="og:title"]')?.content || doc.title || '').toLowerCase().slice(0, 30);
    return before.find(h => name && (h.textContent || '').trim().toLowerCase().startsWith(name.slice(0, 18))) || before.at(-1) || null;
  };
  const picture = el => [...(el.matches('img,picture,video,figure') ? [el] : []), ...el.querySelectorAll('img,video')].some(item => { const box = item.getBoundingClientRect(); return box.width >= 280 && box.height >= 140; });
  const allowedFrame = frame => { try { const url = new URL(frame.src, location.href); return /^https?:$/.test(url.protocol) && (FRAME.test(url.hostname) || url.hostname === 'www.google.com' && /^\/(recaptcha|maps)\//.test(url.pathname)); } catch { return false; } };
  /** What asks the reader something, or says that the text is for subscribers. */
  const questions = () => [...doc.querySelectorAll('dialog[open],[role="dialog"],[role="alertdialog"],[aria-modal="true"],[id*="consent" i],[class*="consent" i],[id*="cookie" i],[id^="sp_message"],[id*="onetrust" i],[id*="didomi" i],[class*="paywall" i],[id*="paywall" i],[class*="regwall" i],[class*="piano" i],[id*="piano" i],[class*="tp-" i],[id*="captcha" i],iframe')].filter(el => {
    // Some sites name the whole page after their paywall: what holds the story is not a question.
    if (!shown(el) || el.contains(held.body)) return false;
    const box = el.getBoundingClientRect(), name = called(el), frame = el.tagName === 'IFRAME'; if (box.width < 120 || box.height < 40) return false;
    // An offer in the site's own bar goes with the bar.
    if (el.closest('header,nav,[role="banner"]') && box.width * box.height < innerWidth * innerHeight * 0.25) return false;
    if (frame) return /captcha|challenge|consent|privacy-mgmt|sp-prod|tinypass|piano|poool|zephr/i.test(el.src || '');
    if (has(el, AD) || /newsletter|push-?notif|app-?banner/i.test(name)) return false;
    return WALL.test(name) || ASKS.test(name) || box.width * box.height > innerWidth * innerHeight * 0.25;
  });

  const run = () => {
    if (!doc.body) return false;
    if (held.whole) { for (const el of doc.querySelectorAll(`[${mark}="around"]`)) el.removeAttribute(mark); return Boolean(held.body?.isConnected); }
    if (!held.body?.isConnected) { held.body = findBody(); held.title = held.body && findTitle(held.body); }
    const { body, title } = held;
    if (!body) {
      // A page of another kind (a broadcast, a list): it stays, without the site's own bars. A short page is a question, and stays whole.
      if ((doc.body.innerText || '').length > 1_500) for (const el of doc.querySelectorAll('header,nav,footer,[role="banner"],[role="navigation"],[role="contentinfo"]')) if (!el.querySelector('h1') && !el.closest('article,main,dialog,[role="dialog"]')) { leave(el, 'around'); held.bars = true; }
      return false;
    }
    for (const el of doc.querySelectorAll(`[${mark}="empty"]`)) el.removeAttribute(mark);
    // Some sites set the headline, and even their own bar, inside the part that holds the text: that part is then looked through too.
    const inside = Boolean(title && body.contains(title)), text = length(body), keep = new Set([...(inside ? [] : [body]), ...questions()]), path = new Set();
    if (title) keep.add(title);
    for (const el of keep) for (let up = el.parentElement; up; up = up.parentElement) path.add(up);
    let top = body; while (title && !top.contains(title)) top = top.parentElement;
    const between = el => title && el.compareDocumentPosition(title) & Node.DOCUMENT_POSITION_PRECEDING && el.compareDocumentPosition(body) & Node.DOCUMENT_POSITION_FOLLOWING;
    /** The site's own bar or foot: no headline, no story text, mostly places to go. */
    const bar = el => el.matches('header,footer,[role="banner"],[role="contentinfo"]') && !el.querySelector('h1,h2') && length(el) < Math.max(400, text * 0.2) && el.querySelectorAll('a,button').length > 2;
    const plain = el => (!has(el, AD) || el.matches('img,picture,figure')) && !has(el, AROUND) && !el.matches('nav,aside,form,[role="navigation"],[role="banner"],iframe') && !bar(el);
    const stays = el => {
      if (!top.contains(el) || !plain(el) && length(el) < text * 0.35) return WALL.test(called(el)) && shown(el);
      if (WALL.test(called(el))) return true;
      if (between(el) || inside && body.contains(el) && el.compareDocumentPosition(title) & Node.DOCUMENT_POSITION_PRECEDING) return true;
      if (title && el.compareDocumentPosition(title) & Node.DOCUMENT_POSITION_FOLLOWING) return picture(el) && el.querySelectorAll('a').length < 4 || length(el) > 0 && length(el) < 60 && el.querySelectorAll('a').length < 3;
      return false;
    };
    const walk = parent => { for (const el of parent.children) {
      if (NOT_DRAWN.test(el.tagName)) continue;
      if (keep.has(el)) bring(el); else if (path.has(el)) { bring(el); walk(el); } else if (stays(el)) bring(el); else leave(el, 'around');
    } };
    walk(doc.body);
    // Inside what stays: advertisements, boxes of other stories, frames of unknown kind, and pictures that lead to another site.
    for (const el of top.querySelectorAll('*')) {
      if (el.hasAttribute(mark) || keep.has(el) || path.has(el) || NOT_DRAWN.test(el.tagName) || el.closest('svg')) continue;
      const tag = el.tagName;
      if (tag === 'IFRAME') { if (!allowedFrame(el)) leave(el, 'ad'); continue; }
      if (length(el) > text * 0.35 || WALL.test(called(el))) continue;
      // A picture named after an advertisement place can be the story's own ("block-image-ads hero"): its link decides, below.
      if (has(el, AD) && !el.matches('img,picture,figure')) { leave(el, 'ad'); continue; }
      if (length(el) < 160 && LABEL.test(getComputedStyle(el, '::before').content.replace(/^["']|["']$/g, '').trim())) { leave(el, 'ad'); continue; }
      if (/^(NAV|ASIDE|FORM)$/.test(tag) || bar(el) || has(el, AROUND) && !el.matches('figure,picture,img,video,p,h2,h3,span,a')) { leave(el, 'around'); continue; }
      if (tag === 'A' && el.querySelector('img') && !el.closest('figure') && length(el) < 90) { try { if (new URL(el.href).hostname.split('.').slice(-2).join('.') !== location.hostname.split('.').slice(-2).join('.')) leave(el, 'ad'); } catch { /* no address */ } }
    }
    const texts = doc.createTreeWalker(top, NodeFilter.SHOW_TEXT), labels = [], away = [];
    for (let node = texts.nextNode(); node; node = texts.nextNode()) { const value = (node.nodeValue || '').trim(); if (value.length > 1 && value.length < 90 && LABEL.test(value)) labels.push(node.parentElement); else if (value.length > 5 && value.length < 90 && AWAY.test(value)) away.push(node.parentElement); }
    const lines = [...top.querySelectorAll('p')].filter(p => length(p) > 90 && !p.closest('a'));
    for (const head of away) { let el = head; if (!el || el.closest(`[${mark}],h1`) || lines.some(p => p.contains(el))) continue; while (el.parentElement && el.parentElement !== body && !path.has(el.parentElement) && !lines.some(p => el.parentElement.contains(p))) el = el.parentElement; if (!keep.has(el) && !path.has(el) && length(el) < text * 0.5) leave(el, 'around'); }
    for (const label of labels) { let el = label; if (!el || el.closest(`[${mark}]`)) continue; while (el.parentElement && el.parentElement !== body && !path.has(el.parentElement) && length(el.parentElement) < 160 && !el.parentElement.querySelector('h1')) el = el.parentElement; if (!keep.has(el) && !path.has(el)) leave(el, 'ad'); }
    // The room that was kept for an advertisement closes; a part that is filled later comes back.
    for (const el of top.querySelectorAll('div,section,span,figure,ul')) if (!el.closest(`[${mark}]`) && !path.has(el) && !keep.has(el) && length(el) === 0 && !el.querySelector('img,picture,video,audio,canvas,svg,object,math,input,button,iframe') && el.getBoundingClientRect().height > 30 && getComputedStyle(el).backgroundImage === 'none') leave(el, 'empty');
    // A bar that is gone needs no room above the page.
    for (const el of [doc.documentElement, doc.body]) for (const side of ['padding-top', 'margin-top']) if (parseFloat(getComputedStyle(el)[side === 'padding-top' ? 'paddingTop' : 'marginTop']) > 24) el.style.setProperty(side, '12px', 'important');
    return true;
  };
  const found = run();
  if (!held.watch) {
    // Pages go on adding parts for a long time; each new part is looked at before it stands for long.
    held.watch = new MutationObserver(() => { held.timer ||= setTimeout(() => { held.timer = 0; run(); }, 120); });
    held.watch.observe(doc.documentElement, { childList: true, subtree: true });
    addEventListener('load', () => run(), { once: true });
  }
  return { article: found, bars: found || Boolean(held.bars) };
}
const tidyCode = whole => `(${tidy})(${JSON.stringify({ mark: LEFT_OUT, frames: FRAMES.source, whole: Boolean(whole) })})`;

module.exports = { AUCTIONS, SERVERS, FRAMES, LEFT_OUT, SHEET, RESULTS_SHEET, advertRequest, tidyCode };
