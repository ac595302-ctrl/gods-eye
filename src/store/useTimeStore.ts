import { create } from 'zustand';
import { startVisibilityOwnedInterval } from '../utils/visibilityScheduler';

interface TimeState {
  currentTime: Date;
  timeString: string;
  isoString: string;
  year: number;
  location: { latitude: number; longitude: number } | null;
  locationString: string;
  updateTime: () => void;
  setLocation: (loc: { latitude: number; longitude: number }) => void;
  getTimeContext: () => string;
}

export const useTimeStore = create<TimeState>((set, get) => ({
  currentTime: new Date(),
  timeString: new Date().toLocaleString(),
  isoString: new Date().toISOString(),
  year: new Date().getFullYear(),
  location: null,
  locationString: 'Unknown Location',
  updateTime: () => {
    const now = new Date();
    set({
      currentTime: now,
      timeString: now.toLocaleString(),
      isoString: now.toISOString(),
      year: now.getFullYear(),
    });
  },
  setLocation: (loc) => {
    set({
      location: loc,
      locationString: `Lat: ${loc.latitude.toFixed(4)}, Long: ${loc.longitude.toFixed(4)}`
    });
  },
  getTimeContext: () => {
    const state = get();
    return `Current Date and Time: ${state.isoString} (Year: ${state.year})\nUser Location: ${state.locationString}`;
  }
}));

// Start a visibility-owned timer so hidden tabs retain no recurring wake-up.
if (typeof window !== 'undefined' && !(window as any).__godsEyeTimeStoreStarted) {
  (window as any).__godsEyeTimeStoreStarted = true;
  startVisibilityOwnedInterval(() => useTimeStore.getState().updateTime(), 60_000, { appWide: true });
}
