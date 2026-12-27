/** Lightweight loader for the Google Maps JavaScript API. */

let loaderPromise: Promise<boolean> | null = null;

export function getGoogleMapsApiKey(): string {
  return String(import.meta.env.VITE_GOOGLE_MAPS_API_KEY ?? "").trim();
}

export function loadGoogleMapsScript(apiKey: string): Promise<boolean> {
  if (typeof window === "undefined" || !apiKey) {
    return Promise.resolve(false);
  }
  const win = window as unknown as {
    google?: { maps?: { Map?: unknown } };
    gm_authFailure?: () => void;
  };
  if (win.google?.maps?.Map) {
    return Promise.resolve(true);
  }
  if (loaderPromise) {
    return loaderPromise;
  }

  loaderPromise = new Promise<boolean>((resolve) => {
    const scriptId = "tg-google-maps-sdk";
    const existing = document.getElementById(scriptId) as HTMLScriptElement | null;

    const prevAuthFailure = win.gm_authFailure;
    win.gm_authFailure = () => {
      if (typeof prevAuthFailure === "function") prevAuthFailure();
      loaderPromise = null;
      resolve(false);
    };

    if (existing) {
      existing.addEventListener("load", () => resolve(Boolean(win.google?.maps?.Map)), {
        once: true,
      });
      existing.addEventListener(
        "error",
        () => {
          loaderPromise = null;
          resolve(false);
        },
        { once: true }
      );
      return;
    }

    const script = document.createElement("script");
    script.id = scriptId;
    script.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(apiKey)}`;
    script.async = true;
    script.defer = true;
    script.onload = () => resolve(Boolean(win.google?.maps?.Map));
    script.onerror = () => {
      loaderPromise = null;
      resolve(false);
    };
    document.head.appendChild(script);
  });

  return loaderPromise;
}
