import { createHash } from 'node:crypto';
import { pictureCodec } from '../../../../platform/media/server/smallPicture';

// The city returned this identical branded "Image Unavailable" JPEG for six
// published camera IDs on 30 Dec 2026. Match exact publisher content.
const AUSTIN_UNAVAILABLE_IMAGE_SHA256 = 'db8d3ffca668cac202fd73df14bcc10e703b22f166903e8ff9937998d963e08e';

// Caltrans adds a current timestamp at the bottom of its "Temporarily
// Unavailable" JPEG. This binary thumbnail of the remainder identifies the
// same publisher card across different timestamp encodings (D4/D9, 30 Dec 2026).
const CALTRANS_UNAVAILABLE_PATTERN = Buffer.from(
  '000000000000000000000000000000000000000000000000000000000000000040008000c0ffff07c0ffbb020000000200000000a0bbff03c0ffff0300000000000000000000000000000000000000000000000000000000000000',
  'hex',
);

export async function isKnownUnavailableCameraFrame(url: string, bytes: Buffer) {
  const host = new URL(url).hostname;
  if (host === 'cctv.austinmobility.io') {
    return createHash('sha256').update(bytes).digest('hex') === AUSTIN_UNAVAILABLE_IMAGE_SHA256;
  }
  if (host !== 'cwwp2.dot.ca.gov') return false;
  // Limit decoding to the exact dimensions of the observed publisher card.
  const sharp = pictureCodec();
  if (!sharp) return false;
  try {
    const jpeg = sharp(bytes, { limitInputPixels: 1_000_000, animated: false });
    const metadata = await jpeg.metadata();
    if (metadata.format !== 'jpeg' || metadata.width !== 320 || metadata.height !== 260) return false;
    const pixels = await jpeg.extract({ left: 0, top: 0, width: 320, height: 224 })
      .resize(32, 22, { fit: 'fill' }).greyscale().raw().toBuffer();
    let differences = 0;
    for (let index = 0; index < pixels.length; index++) {
      const expectedDark = (CALTRANS_UNAVAILABLE_PATTERN[index >> 3] & (1 << (index % 8))) !== 0;
      if ((pixels[index] < 180) !== expectedDark && ++differences > 8) return false;
    }
    return true;
  } catch {
    return false; // The caller validates image format and the client decodes the image.
  }
}
