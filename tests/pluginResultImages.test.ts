import assert from 'node:assert/strict';
import { PLUGIN_IMAGE_TOOL, splitPluginImages } from '../src/features/ask-ai/server/research/pluginResultImages';

// A 1-pixel PNG (68 bytes) as the gateway passes it.
const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLttAAAAABJRU5ErkJggg==';

const split = splitPluginImages({ untrusted: true, text: 'A synthetic chart', imageItems: [{ imageUrl: png }, { imageUrl: 'data:image/gif;base64,R0lGODlhAQABAAAAACw=' }, { imageUrl: 'https://example.test/a.png' }], omittedBlocks: 0 });
assert.deepEqual(split.rest, { untrusted: true, text: 'A synthetic chart', omittedBlocks: 0 }, 'the text part keeps every field but the image data');
assert.equal(split.images.length, 1, 'only well-formed PNG, JPEG or WEBP data URLs are passed as images');
assert.equal(split.images[0].mimeType, 'image/png');
assert.equal(split.images[0].bytes, Buffer.from(png.split(',')[1], 'base64').length, 'the byte count is the decoded size');
assert.equal(split.images[0].imageUrl, png);

assert.deepEqual(splitPluginImages('plain text'), { rest: 'plain text', images: [] });
assert.deepEqual(splitPluginImages({ text: 'no images' }), { rest: { text: 'no images' }, images: [] }, 'a result without imageItems is unchanged');
assert.deepEqual(splitPluginImages(null), { rest: null, images: [] });

assert.equal(PLUGIN_IMAGE_TOOL.name, 'research_plugin_image');
assert.match(PLUGIN_IMAGE_TOOL.description, /image\(\) helper/);
assert.deepEqual((PLUGIN_IMAGE_TOOL.inputSchema as { required: string[] }).required, ['ref']);
console.log('pluginResultImages: ok');
