import {useAppStore} from '../../../store/useAppStore';
import {articlePictureOffers,type PictureOffer} from '../../../shared/articlePictures';
import type {Article} from '../../../store/useNewsStore';

/** The one way news pictures reach Lens: Send reporting's "Send pictures to Lens" and Coverage Lens's story button both
 * use it, so the set, its order and the window are the same (owner, 3 Dec 2026). Lens shows the set; the first picture
 * that opens is shown and the rest wait. Nothing is fetched, looked up or saved by sending. */
export function storyPictureOffers(articles: readonly Pick<Article, 'title' | 'image'>[], shown: readonly string[] = []): PictureOffer[] {
  return articlePictureOffers(articles, shown, window.location.origin);
}

export function sendPicturesToLens(offers: readonly PictureOffer[], title: string) {
  if (!offers.length) return false;
  useAppStore.getState().openWindow('lens', 'Lens', {pictures: offers, title: title.slice(0, 200) || 'Sent pictures'}, {width: 1240, height: 820});
  return true;
}
