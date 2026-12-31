import assert from 'node:assert/strict';
import { clampCardFrame, frameBesidePanels, framesCross, openCardFrame, PINNED_CARD_MIN, type CardFrame } from '../src/features/world-map/ui/mapCardFrames';
import { closeCard, foldCard, keepCard, keptCameras, keptCardId, mapCardTitle, moveCard, OPEN_CAMERA_LIMIT, OPEN_CARD_LIMIT, raiseCard, readKeptCards, replaceCard, settleCards, withCameras, writeKeptCards, type KeptCard } from '../src/features/world-map/ui/keptCards';

const area = { width: 1300, height: 720 };
// A panel has priority: a card under it moves into the free lane, and its chosen place is what it returns to.
const chosen: CardFrame = { x: 840, y: 12, width: 448, height: 520 };
assert.deepEqual(frameBesidePanels(chosen, area, { left: 12, right: 1288 }), chosen, 'nothing is in the way: the card is where it was put');
const beside = frameBesidePanels(chosen, area, { left: 12, right: 920 });
assert.equal(beside.x + beside.width, 920, 'the card ends where the Live Geo Feed starts');
assert.equal(beside.width, 448, 'and keeps its size');
assert.equal(frameBesidePanels({ ...chosen, x: 40 }, area, { left: 360, right: 1288 }).x, 360, 'the layers panel moves a card to its right');
const narrow = frameBesidePanels(chosen, area, { left: 400, right: 720 });
assert.equal(narrow.width, 320, 'a card wider than the lane narrows'); assert.equal(narrow.x, 400);
assert.deepEqual(frameBesidePanels(chosen, area, { left: 600, right: 700 }), clampCardFrame(chosen, area, PINNED_CARD_MIN), 'no room for a card: it stays where it was put');
// New cards take free places, rightmost first, and never cover one while there is room.
const lane = { left: 12, right: 1288 }, size = { width: 400, height: 520 }, taken: CardFrame[] = [];
for (let index = 0; index < 3; index++) { const frame = openCardFrame(size, area, lane, taken); assert.ok(!taken.some(card => framesCross(frame, card)), `card ${index} covers nothing`); taken.push(frame); }
assert.equal(taken[0].x + taken[0].width, 1288);
const fourth = openCardFrame(size, area, lane, taken);
assert.ok(fourth.x >= 12 && fourth.y >= 12 && fourth.x + fourth.width <= 1288 && fourth.y + fourth.height <= 720, 'a full map steps the next card, inside the map');

// The list: pin, raise, fold, close, limits.
const news = (id: string) => ({ name: `Story ${id}`, lat: 30, lng: -97, newsGeoPoint: { id, title: `Story ${id}`, source: 'AP', url: `https://news.example/${id}` } });
const camera = (id: string) => ({ name: `Camera ${id}`, lat: 40, lng: -74, cameraId: id, spots: ['CCTV'], image: `https://cams.example/${id}.jpg`, publicTrafficCamera: { id, name: `Camera ${id}`, providerLabel: 'NYC', imageUrl: `https://cams.example/${id}.jpg` } });
let cards: KeptCard[] = keepCard([], camera('a'), chosen);
assert.deepEqual(cards[0].frame, chosen, 'a pinned camera stays in place'); assert.equal(cards[0].id, 'camera:a'); assert.equal(cards[0].open, true);
cards = keepCard(cards, news('1'), chosen); cards = keepCard(cards, news('1'), chosen);
assert.equal(cards.length, 2, 'one record has one card');
assert.equal(raiseCard(cards, 'camera:a').at(-1)!.id, 'camera:a', 'the card that was touched is on top');
assert.equal(raiseCard(cards, cards.at(-1)!.id), cards, 'the top card changes nothing');
const folded = foldCard(cards, 'camera:a'); assert.equal(folded.find(card => card.id === 'camera:a')!.open, false);
const reopened = raiseCard(folded, 'camera:a'); assert.deepEqual(reopened.at(-1), { ...cards[0], open: true }, 'a folded card opens again where it was');
assert.equal(closeCard(cards, 'camera:a').length, 1);
let many: KeptCard[] = [];
for (let index = 0; index < 9; index++) many = keepCard(many, news(String(index)), chosen);
assert.equal(many.filter(card => card.open).length, OPEN_CARD_LIMIT, 'only so many cards are open'); assert.equal(many.length, 9, 'the others are folded, not lost');
assert.deepEqual(many.filter(card => !card.open).map(card => card.id), ['news:0', 'news:1', 'news:2'], 'the least recently used fold first');
let cameras: KeptCard[] = [];
for (let index = 0; index < 6; index++) cameras = keepCard(cameras, camera(String(index)), chosen);
assert.equal(cameras.filter(card => card.open).length, OPEN_CAMERA_LIMIT, 'open cameras read pictures, so fewer stay open');
assert.equal(keptCameras(cameras).length, 6, 'every pinned camera is still recorded and saved');
// Stepping to another camera keeps the card; stepping onto a pinned one shows that one.
const stepped = replaceCard(cards, 'camera:a', camera('b')); assert.deepEqual(stepped.map(card => card.id), ['camera:b', 'news:1']); assert.deepEqual(stepped[0].frame, chosen);
assert.equal(replaceCard(keepCard(cards, camera('b'), chosen), 'camera:a', camera('b')).at(-1)!.id, 'camera:b');
const openSky = { id:'aviation:abc123', layerId:'aviation', source:'OpenSky', name:'Licensed current aircraft', lat:31,lng:-98 };
assert.equal(keepCard(cards, openSky, chosen), cards, 'a licensed observation cannot be converted into a kept card');
assert.equal(replaceCard(cards, 'camera:a', openSky), cards, 'a kept camera cannot become a licensed observation');
assert.equal(keepCard(cards, {...openSky,source:'ADSB.lol (regional)'}, chosen).length, 3, 'the regional source keeps its existing behavior');
// Pinning a second card in the same place leaves the first where it shows now.
const settled = settleCards(cards, chosen, new Map([['camera:a', beside]])); assert.deepEqual(settled[0].frame, beside); assert.deepEqual(settled[1].frame, chosen);
// Restart: cameras, public news and places come back; a private or sourceless card does not.
const store = new Map<string, string>(), storage = { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => { store.set(key, value); } };
const withPrivate = keepCard(moveCard(cards, 'news:1', beside), { name: 'Private point', lat: 1, lng: 2, objectId: 'wm_private' }, chosen);
writeKeptCards(withPrivate, storage);
const restored = readKeptCards(storage); assert.deepEqual(restored.map(card => card.id), ['camera:a', 'news:1']); assert.deepEqual(restored[1].frame, beside);
assert.equal(readKeptCards(storage, [{ id: 'old', name: 'Old', lat: 1, lng: 1, provider: 'TfL' }])[0].id, 'camera:old', 'cameras pinned before this version are kept, folded');
store.set('world-map-kept-cards-v1', '{broken'); assert.deepEqual(readKeptCards(storage), []);
// A saved view names its cameras; other cards stay.
assert.deepEqual(withCameras(cards, [{ id: 'z', name: 'Z', lat: 1, lng: 1, provider: 'NYC' }]).map(card => card.id), ['camera:z', 'news:1']);
assert.equal(mapCardTitle(news('1')), 'News · AP'); assert.equal(keptCardId({ placeObjectId: 'p', lat: 1, lng: 1 }), 'place:p');
console.log('map kept cards: places, panel priority, limits, stepping and restart passed');
