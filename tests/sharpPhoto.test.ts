import assert from 'node:assert/strict';
import {covers, noteSize, pagePhoto, pagePhotoNow, photoOrder, sizeOf, widthInAddress} from '../src/features/global-feed/ui/sharpPhoto';
const place = {width: 655, height: 368};
assert.equal(covers({width: 655, height: 368}, place), true); assert.equal(covers({width: 480, height: 270}, place), false);
assert.equal(covers({width: 900, height: 300}, place), false, 'A wide strip would be enlarged to fill the height.');
assert.equal(widthInAddress('https://i.example/a/img.jpg?width=140&quality=85'), 140); assert.equal(widthInAddress('https://ichef.example/ace/standard/1024/cps/a.jpg'), 1024);
assert.equal(widthInAddress('https://i.example/up/photo-1200x675.jpg'), 1200); assert.equal(widthInAddress('https://i.example/up/photo.jpg'), null);
// Sharp on a dense screen first, then the unknown one, then just enough, the too small one last.
const [small, enough, unknown, sharp] = ['https://i.example/a.jpg?w=300', 'https://i.example/b.jpg?w=700', 'https://i.example/c.jpg', 'https://i.example/d.jpg?w=1600'];
assert.deepEqual(photoOrder([small, enough, unknown, sharp], 655, 2), [sharp, unknown, enough, small]); assert.deepEqual(photoOrder([small, enough, unknown, sharp], 655, 1), [enough, sharp, unknown, small]);
noteSize(unknown, {width: 320, height: 180}); assert.deepEqual(photoOrder([unknown, enough], 655, 2), [enough, unknown], 'A measured photo is no longer unknown.');
for (let i = 0; i < 450; i++) noteSize('https://i.example/n' + i, {width: 1, height: 1}); assert.equal(sizeOf(unknown), undefined, 'Only the newest 400 are remembered.'); assert.ok(sizeOf('https://i.example/n449'));
// Page photos: asked together, at most eight at a time, remembered; a failed request is no answer.
const asked: any[] = []; let fail = false;
globalThis.fetch = (async (_url: string, init: any) => { const body = JSON.parse(init.body); asked.push(body); if (fail) throw Error('offline'); return {ok: true, json: async () => ({images: body.ids.map((id: string) => ({id, image: id === 'a3' ? '' : `https://i.example/${id}.jpg`}))})}; }) as any;
const images = await Promise.all([...Array.from({length: 10}, (_, i) => pagePhoto('a' + i)), pagePhoto('a1')]);
assert.deepEqual(asked.map(body => body.ids.length), [8, 2]); assert.equal(asked[0].larger, true); assert.equal(images[1], 'https://i.example/a1.jpg'); assert.equal(images[3], ''); assert.equal(pagePhotoNow('a3'), '', 'No photo is an answer too.');
await pagePhoto('a1'); assert.equal(asked.length, 2);
fail = true; assert.equal(await pagePhoto('later'), ''); assert.equal(pagePhotoNow('later'), undefined); fail = false; assert.equal(await pagePhoto('later'), 'https://i.example/later.jpg');
console.log('ok sharp photos');
