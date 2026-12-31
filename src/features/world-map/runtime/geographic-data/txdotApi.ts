export interface District {
  code: string;
  name: string;
}

export interface Camera {
  icd_Id: string;
  name: string;
  latitude: number;
  longitude: number;
  districtCode: string;
  roadway: string;
  statusDescription: string;
}

export interface CameraSnapshot {
  icd_Id: string;
  snippet: string | null;
  timestampFormatted: string;
}

const BASE_URL = '/api/txdot';

export const fetchDistricts = async (signal?: AbortSignal): Promise<District[]> => {
  const res = await fetch(`${BASE_URL}/districts`, { signal });
  if (!res.ok) throw new Error('Failed to fetch districts');
  const data = await res.json();
  if (!Array.isArray(data) || data.some(district => !district || typeof district.code !== 'string' || !district.code.trim())) throw new Error('TxDOT returned an invalid district list');
  return data;
};

export const fetchCamerasForDistrict = async (districtCode: string, signal?: AbortSignal): Promise<Camera[]> => {
  const res = await fetch(`${BASE_URL}/DistrictIts/GetCctvStatusListByDistrict?districtCode=${encodeURIComponent(districtCode)}`, { signal });
  if (!res.ok) throw new Error(`Failed to fetch cameras for district ${districtCode}`);
  const data = await res.json();
  if (!data?.roadwayCctvStatuses || typeof data.roadwayCctvStatuses !== 'object' || Array.isArray(data.roadwayCctvStatuses)) throw new Error('TxDOT returned an invalid roadway camera list');
  
  const cameras: Camera[] = [];
  if (data.roadwayCctvStatuses) {
    for (const roadway in data.roadwayCctvStatuses) {
      if (!Array.isArray(data.roadwayCctvStatuses[roadway])) continue;
      for (const cam of data.roadwayCctvStatuses[roadway]) {
        if (!cam || [cam.latitude, cam.longitude].some(value => !['number', 'string'].includes(typeof value) || (typeof value === 'string' && !value.trim()))) continue;
        const lat = Number(cam.latitude);
        const lng = Number(cam.longitude);
        if (Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180) {
          cameras.push({
            icd_Id: cam.icd_Id,
            name: cam.name,
            latitude: lat,
            longitude: lng,
            districtCode,
            roadway: cam.equipLoc?.roadway || roadway,
            statusDescription: cam.statusDescription,
          });
        }
      }
    }
  }
  return cameras;
};

export const fetchCameraSnapshot = async (icdId: string, districtCode: string): Promise<CameraSnapshot> => {
  const res = await fetch(`${BASE_URL}/DistrictIts/GetCctvSnapshotByIcdId?icdId=${encodeURIComponent(icdId)}&districtCode=${districtCode}`);
  if (!res.ok) throw new Error(`Failed to fetch snapshot for camera ${icdId}`);
  return res.json();
};
