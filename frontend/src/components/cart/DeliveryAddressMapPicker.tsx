import { useEffect, useRef, useState } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { LocateFixed, MapPin, Search, ShieldAlert } from "lucide-react";

import { getGoogleMapsApiKey, loadGoogleMapsScript } from "../../lib/googleMaps";

const CITY_CENTERS: Record<string, [number, number]> = {
  Bengaluru: [12.9716, 77.5946],
  Chennai: [13.0827, 80.2707],
  Delhi: [28.6139, 77.209],
  Hyderabad: [17.385, 78.4867],
  Mumbai: [19.076, 72.8777],
  Pune: [18.5204, 73.8567],
};

interface DeliveryAddressMapPickerProps {
  city: string;
  onSelectAddress: (payload: { address: string; lat: number; lng: number }) => void;
  autoDetect?: boolean;
}

async function reverseGeocode(lat: number, lng: number, useGoogle: boolean): Promise<string> {
  if (useGoogle) {
    const gmaps = (window as unknown as { google?: { maps?: any } }).google?.maps;
    if (gmaps?.Geocoder) {
      const result = await new Promise<string | null>((resolve) => {
        const geocoder = new gmaps.Geocoder();
        geocoder.geocode(
          { location: { lat, lng } },
          (results: Array<{ formatted_address?: string }> | null, status: string) => {
            if (status === "OK" && results && results[0]?.formatted_address) {
              resolve(results[0].formatted_address);
            } else {
              resolve(null);
            }
          }
        );
      });
      if (result) return result;
    }
  }
  try {
    const res = await fetch(
      `https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=18&addressdetails=1&lat=${encodeURIComponent(
        String(lat)
      )}&lon=${encodeURIComponent(String(lng))}`
    );
    if (res.ok) {
      const data = (await res.json()) as {
        display_name?: string;
        address?: Record<string, string>;
      };
      if (data.address) {
        const a = data.address;
        const parts = [
          a.house_number,
          a.building || a.amenity,
          a.road,
          a.neighbourhood || a.residential,
          a.suburb || a.city_district || a.town,
          a.city || a.county || a.state_district,
          a.state,
          a.postcode,
        ].filter((p): p is string => Boolean(p && p.trim()));
        if (parts.length >= 2) {
          return parts.join(", ");
        }
      }
      if (data.display_name) return data.display_name;
    }
  } catch {
    // Fallback to coordinates below
  }
  return `Pinned location (${lat.toFixed(5)}, ${lng.toFixed(5)})`;
}

export function DeliveryAddressMapPicker({
  city,
  onSelectAddress,
  autoDetect = false,
}: DeliveryAddressMapPickerProps) {
  const defaultCenter = CITY_CENTERS[city] ?? CITY_CENTERS.Hyderabad;
  const [coords, setCoords] = useState<[number, number] | null>(null);
  const [showMap, setShowMap] = useState(false);
  const [isLocating, setIsLocating] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<
    Array<{ label: string; lat: number; lng: number }>
  >([]);
  const [isSearching, setIsSearching] = useState(false);
  const [permissionState, setPermissionState] = useState<
    "idle" | "granted" | "denied" | "error"
  >("idle");
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const googleMapsKey = getGoogleMapsApiKey();
  const [mapEngine, setMapEngine] = useState<"google" | "leaflet">(
    googleMapsKey ? "google" : "leaflet"
  );

  const leafletContainerRef = useRef<HTMLDivElement | null>(null);
  const leafletMapRef = useRef<L.Map | null>(null);
  const leafletMarkerRef = useRef<L.Marker | null>(null);
  const didAutoDetectRef = useRef(false);

  const gmapsContainerRef = useRef<HTMLDivElement | null>(null);
  const gmapRef = useRef<any>(null);
  const gmarkerRef = useRef<any>(null);

  const applyPinnedLocation = async (
    lat: number,
    lng: number,
    useGoogle: boolean,
    accuracyM?: number
  ) => {
    setCoords([lat, lng]);
    setStatusMessage("Resolving exact street address...");
    let shouldUseGoogle = useGoogle;
    if (shouldUseGoogle && googleMapsKey) {
      const loaded = await loadGoogleMapsScript(googleMapsKey);
      if (!loaded) shouldUseGoogle = false;
    }
    const resolved = await reverseGeocode(lat, lng, shouldUseGoogle);
    onSelectAddress({ address: resolved, lat, lng });
    if (accuracyM != null && Number.isFinite(accuracyM)) {
      const rounded = Math.round(accuracyM);
      setStatusMessage(
        rounded > 150
          ? `Pinned at ${lat.toFixed(5)}, ${lng.toFixed(5)} (±${rounded}m — coarse Wi-Fi/IP fix; drag pin to your exact building)`
          : `Pinned at ${lat.toFixed(5)}, ${lng.toFixed(5)} (±${rounded}m accuracy)`
      );
    } else {
      setStatusMessage(`Pinned at ${lat.toFixed(5)}, ${lng.toFixed(5)}`);
    }
  };

  const requestLocationPermission = () => {
    setShowMap(true);
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setPermissionState("error");
      setStatusMessage("Geolocation is not supported in this browser. Click the map to drop a pin.");
      return;
    }
    setIsLocating(true);
    setStatusMessage("Detecting highest-accuracy GPS location...");

    let bestPos: GeolocationPosition | null = null;
    let settled = false;
    let watchId: number | null = null;

    const finalize = (pos: GeolocationPosition) => {
      if (settled) return;
      settled = true;
      if (watchId !== null) navigator.geolocation.clearWatch(watchId);
      setIsLocating(false);
      setPermissionState("granted");
      const nextLat = pos.coords.latitude;
      const nextLng = pos.coords.longitude;
      const accuracyM = pos.coords.accuracy;
      setCoords([nextLat, nextLng]);
      if (mapEngine === "google" && gmapRef.current) {
        gmapRef.current.setCenter({ lat: nextLat, lng: nextLng });
        gmapRef.current.setZoom(17);
        if (gmarkerRef.current) {
          gmarkerRef.current.setPosition({ lat: nextLat, lng: nextLng });
        } else {
          const gmaps = (window as unknown as { google?: { maps?: any } }).google?.maps;
          if (gmaps) {
            gmarkerRef.current = new gmaps.Marker({
              position: { lat: nextLat, lng: nextLng },
              map: gmapRef.current,
              draggable: true,
              title: "Drag to set delivery address",
            });
            gmarkerRef.current.addListener("dragend", () => {
              const p = gmarkerRef.current.getPosition();
              if (p) void applyPinnedLocation(p.lat(), p.lng(), true);
            });
          }
        }
      } else if (leafletMapRef.current) {
        leafletMapRef.current.setView([nextLat, nextLng], 17);
        if (leafletMarkerRef.current) {
          leafletMarkerRef.current.setLatLng([nextLat, nextLng]);
        } else {
          const markerIcon = L.divIcon({
            className: "tg-map-marker",
            html: `<div style="width:28px;height:28px;border-radius:9999px;background:#F97316;border:3px solid #fff;box-shadow:0 4px 12px rgba(0,0,0,0.28);display:flex;align-items:center;justify-content:center;color:#fff;font-size:12px;font-weight:800;">H</div>`,
            iconSize: [28, 28],
            iconAnchor: [14, 14],
          });
          const m = L.marker([nextLat, nextLng], { draggable: true, icon: markerIcon }).addTo(
            leafletMapRef.current
          );
          m.on("dragend", () => {
            const p = m.getLatLng();
            void applyPinnedLocation(p.lat, p.lng, false);
          });
          leafletMarkerRef.current = m;
        }
      }
      void applyPinnedLocation(nextLat, nextLng, Boolean(googleMapsKey), accuracyM);
    };

    const timer = window.setTimeout(() => {
      if (bestPos) finalize(bestPos);
    }, 5000);

    watchId = navigator.geolocation.watchPosition(
      (pos) => {
        if (!bestPos || pos.coords.accuracy < bestPos.coords.accuracy) {
          bestPos = pos;
        }
        // Stop early as soon as we get a tight GPS fix (<= 35m)
        if (pos.coords.accuracy <= 35) {
          window.clearTimeout(timer);
          finalize(pos);
        }
      },
      (err) => {
        if (settled) return;
        if (bestPos) {
          window.clearTimeout(timer);
          finalize(bestPos);
          return;
        }
        settled = true;
        window.clearTimeout(timer);
        if (watchId !== null) navigator.geolocation.clearWatch(watchId);
        setIsLocating(false);
        if (err.code === err.PERMISSION_DENIED) {
          setPermissionState("denied");
          setStatusMessage(
            "Location permission denied. Allow location in browser settings or click anywhere on the map to pin your address."
          );
        } else {
          setPermissionState("error");
          setStatusMessage(
            "Could not get your GPS location. Click anywhere on the map to choose your delivery address."
          );
        }
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }
    );
  };

  // Trigger browser native Allow/Block location popup immediately when opened with autoDetect
  useEffect(() => {
    if (!autoDetect || didAutoDetectRef.current) return;
    didAutoDetectRef.current = true;
    requestLocationPermission();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoDetect]);

  // Initialize Google Maps when opened & key exists
  useEffect(() => {
    if (!showMap || !googleMapsKey || mapEngine !== "google") return;
    let cancelled = false;
    void loadGoogleMapsScript(googleMapsKey).then((ok) => {
      if (cancelled) return;
      const gmaps = (window as unknown as { google?: { maps?: any } }).google?.maps;
      if (!ok || !gmaps || !gmapsContainerRef.current) {
        setMapEngine("leaflet");
        return;
      }
      if (gmapRef.current) return;

      const initial = coords ?? defaultCenter;
      const center = { lat: initial[0], lng: initial[1] };
      const gmap = new gmaps.Map(gmapsContainerRef.current, {
        center,
        zoom: coords ? 16 : 12,
        zoomControl: true,
        gestureHandling: "greedy",
        mapTypeControl: false,
        streetViewControl: false,
        fullscreenControl: false,
      });

      const placeMarker = (lat: number, lng: number) => {
        if (gmarkerRef.current) {
          gmarkerRef.current.setPosition({ lat, lng });
        } else {
          const m = new gmaps.Marker({
            position: { lat, lng },
            map: gmap,
            draggable: true,
            title: "Drag to set delivery address",
          });
          m.addListener("dragend", () => {
            const pos = m.getPosition();
            if (pos) void applyPinnedLocation(pos.lat(), pos.lng(), true);
          });
          gmarkerRef.current = m;
        }
      };

      if (coords) {
        placeMarker(coords[0], coords[1]);
      }

      gmap.addListener("click", (ev: any) => {
        if (!ev?.latLng) return;
        const lat = ev.latLng.lat();
        const lng = ev.latLng.lng();
        placeMarker(lat, lng);
        void applyPinnedLocation(lat, lng, true);
      });

      gmapRef.current = gmap;
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showMap, googleMapsKey, mapEngine]);

  // Fallback Leaflet map when opened
  useEffect(() => {
    if (!showMap || mapEngine !== "leaflet") return;
    if (!leafletContainerRef.current || leafletMapRef.current) return;

    const initial = coords ?? defaultCenter;
    const map = L.map(leafletContainerRef.current, {
      center: initial,
      zoom: coords ? 16 : 12,
      zoomControl: true,
      scrollWheelZoom: true,
    });
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      attribution: "&copy; OpenStreetMap contributors",
    }).addTo(map);

    const markerIcon = L.divIcon({
      className: "tg-map-marker",
      html: `<div style="width:28px;height:28px;border-radius:9999px;background:#F97316;border:3px solid #fff;box-shadow:0 4px 12px rgba(0,0,0,0.28);display:flex;align-items:center;justify-content:center;color:#fff;font-size:12px;font-weight:800;">H</div>`,
      iconSize: [28, 28],
      iconAnchor: [14, 14],
    });
    const placeMarker = (lat: number, lng: number) => {
      if (leafletMarkerRef.current) {
        leafletMarkerRef.current.setLatLng([lat, lng]);
      } else {
        const m = L.marker([lat, lng], { draggable: true, icon: markerIcon }).addTo(map);
        m.on("dragend", () => {
          const p = m.getLatLng();
          void applyPinnedLocation(p.lat, p.lng, false);
        });
        leafletMarkerRef.current = m;
      }
    };
    if (coords) {
      placeMarker(coords[0], coords[1]);
    }
    map.on("click", (e: L.LeafletMouseEvent) => {
      placeMarker(e.latlng.lat, e.latlng.lng);
      void applyPinnedLocation(e.latlng.lat, e.latlng.lng, false);
    });

    leafletMapRef.current = map;

    return () => {
      map.remove();
      leafletMapRef.current = null;
      leafletMarkerRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showMap, mapEngine]);

  const handleSearch = async () => {
    const q = searchQuery.trim();
    if (!q) return;
    setIsSearching(true);
    setShowMap(true);
    setSearchResults([]);
    try {
      // Prefer Google Geocoder when configured & loaded
      if (googleMapsKey && (await loadGoogleMapsScript(googleMapsKey))) {
        const gmaps = (window as unknown as { google?: { maps?: any } }).google?.maps;
        if (gmaps?.Geocoder) {
          const gResults = await new Promise<
            Array<{ label: string; lat: number; lng: number }>
          >((resolve) => {
            const geocoder = new gmaps.Geocoder();
            geocoder.geocode(
              { address: q, componentRestrictions: { country: "IN" } },
              (results: any[] | null, status: string) => {
                if (status === "OK" && results?.length) {
                  resolve(
                    results.slice(0, 5).map((r) => ({
                      label: String(r.formatted_address || ""),
                      lat: Number(r.geometry.location.lat()),
                      lng: Number(r.geometry.location.lng()),
                    }))
                  );
                } else {
                  resolve([]);
                }
              }
            );
          });
          if (gResults.length > 0) {
            setSearchResults(gResults);
            return;
          }
        }
      }
      // Fallback: OpenStreetMap Nominatim search (scoped to India)
      const res = await fetch(
        `https://nominatim.openstreetmap.org/search?format=jsonv2&countrycodes=in&limit=5&q=${encodeURIComponent(
          q
        )}`
      );
      if (res.ok) {
        const data = (await res.json()) as Array<{
          display_name?: string;
          lat?: string;
          lon?: string;
        }>;
        setSearchResults(
          data
            .filter((item) => item.display_name && item.lat && item.lon)
            .map((item) => ({
              label: item.display_name as string,
              lat: Number(item.lat),
              lng: Number(item.lon),
            }))
        );
      }
    } catch {
      setStatusMessage("Search failed. Try again or click directly on the map.");
    } finally {
      setIsSearching(false);
    }
  };

  const selectSearchResult = (item: { label: string; lat: number; lng: number }) => {
    setSearchResults([]);
    setSearchQuery(item.label);
    setShowMap(true);
    setCoords([item.lat, item.lng]);
    if (mapEngine === "google" && gmapRef.current) {
      gmapRef.current.setCenter({ lat: item.lat, lng: item.lng });
      gmapRef.current.setZoom(17);
      if (gmarkerRef.current) {
        gmarkerRef.current.setPosition({ lat: item.lat, lng: item.lng });
      }
    } else if (leafletMapRef.current) {
      leafletMapRef.current.setView([item.lat, item.lng], 17);
      if (leafletMarkerRef.current) {
        leafletMarkerRef.current.setLatLng([item.lat, item.lng]);
      }
    }
    onSelectAddress({ address: item.label, lat: item.lat, lng: item.lng });
    setStatusMessage(`Pinned at ${item.lat.toFixed(5)}, ${item.lng.toFixed(5)}`);
  };

  return (
    <div className="mt-3 space-y-2.5">
      {/* Live street / apartment search like Swiggy */}
      <div className="relative">
        <div className="flex gap-1.5">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-emerald-700" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  void handleSearch();
                }
              }}
              placeholder="Search apartment, street, area, landmark..."
              className="w-full rounded-xl border border-slate-200 bg-white py-2 pl-8 pr-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-100"
            />
          </div>
          <button
            type="button"
            disabled={isSearching || !searchQuery.trim()}
            onClick={() => void handleSearch()}
            className="rounded-xl bg-emerald-600 px-3 py-2 text-xs font-bold text-white transition hover:bg-emerald-700 disabled:opacity-50"
          >
            {isSearching ? "..." : "Find"}
          </button>
        </div>
        {searchResults.length > 0 ? (
          <ul className="absolute left-0 right-0 z-[500] mt-1 max-h-48 overflow-y-auto rounded-xl border border-slate-200 bg-white shadow-lg">
            {searchResults.map((item, idx) => (
              <li key={`${item.lat}-${item.lng}-${idx}`}>
                <button
                  type="button"
                  onClick={() => selectSearchResult(item)}
                  className="flex w-full items-start gap-2 border-b border-slate-100 px-3 py-2 text-left text-xs text-slate-700 transition last:border-b-0 hover:bg-emerald-50"
                >
                  <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" />
                  <span className="line-clamp-2">{item.label}</span>
                </button>
              </li>
            ))}
          </ul>
        ) : null}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={requestLocationPermission}
          disabled={isLocating}
          className="inline-flex items-center gap-1.5 rounded-xl border border-brand-200 bg-brand-50 px-3 py-1.5 text-xs font-bold text-brand-700 transition hover:bg-brand-100 disabled:opacity-60"
        >
          <LocateFixed className={`h-3.5 w-3.5 ${isLocating ? "animate-spin" : ""}`} />
          {isLocating
            ? "Getting Your Location..."
            : permissionState === "granted"
            ? "Update Current Location"
            : "Use My Current Location"}
        </button>

        <button
          type="button"
          onClick={() => setShowMap((prev) => !prev)}
          className="inline-flex items-center gap-1.5 rounded-xl border border-ink-200 bg-white px-3 py-1.5 text-xs font-semibold text-ink-700 transition hover:border-brand-300"
        >
          <MapPin className="h-3.5 w-3.5 text-brand-500" />
          {showMap ? "Hide Map" : "Choose on Map"}
        </button>
      </div>

      {statusMessage ? (
        <p
          className={`flex items-center gap-1.5 text-[11px] font-medium ${
            permissionState === "denied"
              ? "text-amber-700"
              : permissionState === "granted"
              ? "text-emerald-700"
              : "text-ink-500"
          }`}
        >
          {permissionState === "denied" ? <ShieldAlert className="h-3.5 w-3.5 shrink-0" /> : null}
          <span>{statusMessage}</span>
        </p>
      ) : null}

      {showMap ? (
        <div className="overflow-hidden rounded-2xl border border-ink-200 bg-cream-100">
          {mapEngine === "google" ? (
            <div
              ref={gmapsContainerRef}
              className="h-[240px] w-full"
              aria-label="Pick delivery address on Google Map"
            />
          ) : (
            <div
              ref={leafletContainerRef}
              className="h-[240px] w-full"
              aria-label="Pick delivery address on map"
            />
          )}
          <div className="border-t border-ink-200 bg-white px-3 py-1.5 text-[11px] text-ink-500">
            Click anywhere on the map or drag the pin to set your exact delivery address.
          </div>
        </div>
      ) : null}
    </div>
  );
}
