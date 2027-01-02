type CaptureBridge = { capture(rect: { x: number; y: number; width: number; height: number }): Promise<{ png: Uint8Array }> };

export const mapCaptureBridge = (host: Window | undefined) => (host as { desktopCapture?: CaptureBridge } | undefined)?.desktopCapture;
export const mapCaptureAvailable = (host: Window | undefined = typeof window === 'undefined' ? undefined : window) => Boolean(mapCaptureBridge(host)?.capture);
