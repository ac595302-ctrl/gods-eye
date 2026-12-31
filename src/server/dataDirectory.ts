import path from 'node:path';

/** Single authority for server-owned local state. */
export function godsEyeDataDirectory() {
  const configured = process.env.GODS_EYE_DATA_DIR?.trim();
  return configured ? path.resolve(configured) : path.resolve(process.cwd(), '.data');
}

export function godsEyeDataPath(...segments: string[]) {
  return path.join(godsEyeDataDirectory(), ...segments);
}
