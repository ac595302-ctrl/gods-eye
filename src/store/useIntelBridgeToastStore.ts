import { create } from 'zustand';

export interface IntelBridgeToast {
  id: string;
  title: string;
  message: string;
  source?: string;
  sessionId?: string;
  createdAt: number;
  timeoutMs?: number;
}

interface IntelBridgeToastStore {
  toasts: IntelBridgeToast[];
  pushToast: (toast: Omit<IntelBridgeToast, 'id' | 'createdAt'>) => string;
  dismissToast: (id: string) => void;
  clearToasts: () => void;
}

export const useIntelBridgeToastStore = create<IntelBridgeToastStore>()((set) => ({
  toasts: [],
  pushToast: (toast) => {
    const id = crypto.randomUUID();
    const next: IntelBridgeToast = {
      id,
      createdAt: Date.now(),
      timeoutMs: 6_500,
      ...toast,
    };
    set({ toasts: [next] });
    return id;
  },
  dismissToast: (id) => set((state) => ({
    toasts: state.toasts.filter((toast) => toast.id !== id),
  })),
  clearToasts: () => set({ toasts: [] }),
}));
