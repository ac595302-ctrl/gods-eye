import type { ResearchTool } from '../../../../shared/externalResearch';

/** A reviewed plugin result carries up to two bounded images (pluginGateway `imageItems`). Engines pass them as images,
 * never as text: base64 in a text reply puts megabytes into the model's context. */
export type PluginResultImage = { imageUrl: string; mimeType: string; data: string; bytes: number };

const DATA_URL = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/]+={0,2})$/;

/** The result without its image data, and the well-formed images that were taken out of it. */
export function splitPluginImages(result: unknown): { rest: unknown; images: PluginResultImage[] } {
  if (!result || typeof result !== 'object' || Array.isArray(result) || !Array.isArray((result as { imageItems?: unknown }).imageItems)) return { rest: result, images: [] };
  const images: PluginResultImage[] = [];
  for (const item of (result as { imageItems: unknown[] }).imageItems) {
    const match = item && typeof item === 'object' ? DATA_URL.exec(String((item as { imageUrl?: unknown }).imageUrl ?? '')) : null;
    if (!match) continue;
    const data = match[2], padding = data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0;
    images.push({ imageUrl: match[0], mimeType: match[1], data, bytes: data.length / 4 * 3 - padding });
  }
  return { rest: Object.fromEntries(Object.entries(result).filter(([key]) => key !== 'imageItems')), images };
}

/** Every model in Codex's current catalog calls tools only from a script, and a script receives a tool reply as one
 * string: image items become placeholder lines (live check, 7 Dec 2026). So a plugin result lists its images by ref, and
 * this engine-local tool gives a script one image, as a data: URL for the script's image() helper. It reads no plugin and
 * needs no new approval. A model that called tools directly would get the data URL as text, so each ref is read at most
 * twice. */
export const PLUGIN_IMAGE_TOOL: ResearchTool = {
  name: 'research_plugin_image',
  description: 'Returns one image of an approved research_plugin result in this turn as a base64 data: URL string, by a ref from that result\'s images list, for a script\'s image() helper. Pass the string straight to image(); never print or quote it. Each ref can be read twice.',
  inputSchema: { type: 'object', properties: { ref: { type: 'string', maxLength: 40 } }, required: ['ref'], additionalProperties: false },
};
