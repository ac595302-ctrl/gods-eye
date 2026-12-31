import assert from 'node:assert/strict';
import {articlePictureOffers, originalPictureAddress, PICTURE_OFFER_LIMIT} from '../src/shared/articlePictures.ts';
import {HANDOFF_SELF} from '../src/shared/handoffWording.ts';

const app = 'http://127.0.0.1:3000';
// The Reader's proxy gives back the publisher's address; other app-local pictures and non-web addresses are not sent.
assert.equal(originalPictureAddress('/api/news/reader-media?url=https%3A%2F%2Fcdn.example.com%2Fa.jpg&source=https%3A%2F%2Fexample.com%2F', app), 'https://cdn.example.com/a.jpg');
assert.equal(originalPictureAddress('/assets/logo.png', app), null);
assert.equal(originalPictureAddress('data:image/png;base64,AAAA', app), null);
assert.equal(originalPictureAddress('/api/news/reader-media?url=javascript%3Aalert(1)', app), null);
assert.equal(originalPictureAddress('https://cdn.example.com/b.webp', app), 'https://cdn.example.com/b.webp');

// One article in the Reader: the pictures shown in it first, then its feed picture, without repeats.
const one = articlePictureOffers([{title: 'Flood in the valley', image: 'https://cdn.example.com/feed.jpg'}],
  ['https://cdn.example.com/body-1.jpg', `${app}/api/news/reader-media?url=${encodeURIComponent('https://cdn.example.com/feed.jpg')}`, 'https://cdn.example.com/body-1.jpg'], app);
assert.deepEqual(one.map((offer) => offer.imageUrl), ['https://cdn.example.com/body-1.jpg', 'https://cdn.example.com/feed.jpg']);
assert.ok(one.every((offer) => offer.title === 'Flood in the valley'));

// Several articles: each picture keeps its own article's title; articles without a picture add nothing; at most 24.
const many = articlePictureOffers([{title: 'A', image: 'https://x.example/a.jpg'}, {title: 'B', image: ''}, {title: 'C', image: 'https://x.example/c.jpg'}]);
assert.deepEqual(many, [{imageUrl: 'https://x.example/a.jpg', title: 'A'}, {imageUrl: 'https://x.example/c.jpg', title: 'C'}]);
assert.equal(articlePictureOffers(Array.from({length: 40}, (_, index) => ({title: `T${index}`, image: `https://x.example/${index}.jpg`}))).length, PICTURE_OFFER_LIMIT);
assert.deepEqual(articlePictureOffers([{title: 'No picture', image: ''}]), []);

// The Reader's Send reporting dialog does not offer Open in Article Reader; Global Feed's offers every destination.
assert.equal(HANDOFF_SELF['article-reader'], 'reader');
assert.equal(HANDOFF_SELF['global-feed'], undefined);

console.log('Article pictures: proxy unwrapped, local and unsafe addresses dropped, one set without repeats; the Reader does not offer itself.');
