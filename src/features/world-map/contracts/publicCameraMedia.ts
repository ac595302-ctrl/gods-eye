/** Public image transports shared by the server media gate and saved camera
 * references. Verification of DNS, redirects, bytes and image availability
 * remains in the server's media route. */
const PUBLIC_TRAFFIC_CAMERA_MEDIA_HOSTS = new Set([
  'webcams.nyctmc.org', 'www.seattle.gov', 'cctv.austinmobility.io',
  'images-dim.divas.cloud', 'images-dis.divas.cloud', 'cwwp2.dot.ca.gov',
]);
const PUBLIC_511_CAMERA_HOSTS = new Set([
  '511ny.org', '511ga.org', '511wi.gov', '511.alaska.gov', 'az511.com',
  '511.idaho.gov', 'nvroads.com', 'prod-ut.ibi511.com', '511la.org', '511on.ca',
]);

export function isAllowedPublicTrafficCameraMediaUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.toLowerCase();
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.port) return false;
    if (PUBLIC_TRAFFIC_CAMERA_MEDIA_HOSTS.has(host)) return true;
    // Transport for London keeps its JamCam pictures in this one bucket.
    if (host === 's3-eu-west-1.amazonaws.com') return parsed.pathname.startsWith('/jamcams.tfl.gov.uk/');
    if (host === 'images.wsdot.wa.gov') return /^\/nw\/[a-z0-9_-]+\.jpg$/i.test(parsed.pathname);
    if (host === 'tdcctv.data.one.gov.hk') return /^\/[a-z0-9_-]+\.jpg$/i.test(parsed.pathname);
    if (host === 'weathercam.digitraffic.fi') return /^\/C\d{7}\.jpg$/i.test(parsed.pathname);
    if (host === 'images.data.gov.sg') return /^\/api\/traffic-images\/\d{4}\/\d{2}\/[a-f0-9-]+\.jpe?g$/i.test(parsed.pathname);
    return PUBLIC_511_CAMERA_HOSTS.has(host.replace(/^www\./, '')) && /^\/map\/cctv\/\d+$/i.test(parsed.pathname);
  } catch { return false; }
}
