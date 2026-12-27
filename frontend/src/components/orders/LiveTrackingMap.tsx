import { useEffect, useRef, useState } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { LocateFixed, MapPin, Navigation } from "lucide-react";

import { getGoogleMapsApiKey, loadGoogleMapsScript } from "../../lib/googleMaps";
import type { TrackingDestination, TrackingPartner, TrackingRestaurant } from "../../types/api";

export interface UserGpsLocation {
  lat: number;
  lng: number;
  accuracy?: number;
}

interface LiveTrackingMapProps {
  restaurant: TrackingRestaurant;
  destination: TrackingDestination;
  partner: TrackingPartner;
  status: string;
  userLocation?: UserGpsLocation | null;
}

function makePinIcon(label: string, bg: string, border: string, text: string, pulse = false) {
  return L.divIcon({
    className: "tg-map-marker",
    html: `
      <div style="position:relative;display:flex;align-items:center;justify-content:center;width:36px;height:36px;">
        ${
          pulse
            ? `<span class="tg-rider-pulse" style="position:absolute;inset:0;border-radius:9999px;background:${bg};opacity:0.35;"></span>`
            : ""
        }
        <span style="position:relative;display:flex;align-items:center;justify-content:center;width:32px;height:32px;border-radius:9999px;background:${bg};border:2.5px solid ${border};color:${text};font-size:13px;font-weight:800;box-shadow:0 6px 14px rgba(37,33,31,0.22);">
          ${label}
        </span>
      </div>
    `,
    iconSize: [36, 36],
    iconAnchor: [18, 18],
    popupAnchor: [0, -18],
  });
}

export function LiveTrackingMap({
  restaurant,
  destination,
  partner,
  status,
  userLocation = null,
}: LiveTrackingMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const gmapsContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const gmapRef = useRef<any>(null);
  const griderMarkerRef = useRef<any>(null);
  const gdestMarkerRef = useRef<any>(null);
  const gfullLineRef = useRef<any>(null);
  const gprogLineRef = useRef<any>(null);
  const riderMarkerRef = useRef<L.Marker | null>(null);
  const destMarkerRef = useRef<L.Marker | null>(null);
  const accuracyCircleRef = useRef<L.Circle | null>(null);
  const fullRouteLineRef = useRef<L.Polyline | null>(null);
  const progressLineRef = useRef<L.Polyline | null>(null);
  const [tileError, setTileError] = useState(false);
  const googleMapsKey = getGoogleMapsApiKey();
  const [mapEngine, setMapEngine] = useState<"google" | "leaflet">(
    googleMapsKey ? "google" : "leaflet"
  );

  const effectiveDestLatLng: [number, number] = userLocation
    ? [userLocation.lat, userLocation.lng]
    : [destination.lat, destination.lng];
  const restLatLng: [number, number] = [restaurant.lat, restaurant.lng];
  const riderLatLng: [number, number] = [partner.lat, partner.lng];
  const isLivePartner = !partner.is_simulated;

  // Initialize Google Maps when VITE_GOOGLE_MAPS_API_KEY is configured; fall back to Leaflet on error.
  useEffect(() => {
    if (!googleMapsKey || mapEngine !== "google") return;
    let cancelled = false;
    void loadGoogleMapsScript(googleMapsKey).then((ok) => {
      if (cancelled) return;
      const gmaps = (window as unknown as { google?: { maps?: any } }).google?.maps;
      if (!ok || !gmaps || !gmapsContainerRef.current) {
        setMapEngine("leaflet");
        return;
      }
      if (gmapRef.current) return;

      const restPos = { lat: restaurant.lat, lng: restaurant.lng };
      const destPos = { lat: effectiveDestLatLng[0], lng: effectiveDestLatLng[1] };
      const riderPos = { lat: partner.lat, lng: partner.lng };

      const gmap = new gmaps.Map(gmapsContainerRef.current, {
        center: restPos,
        zoom: 13,
        zoomControl: true,
        gestureHandling: "greedy",
        mapTypeControl: false,
        streetViewControl: false,
        fullscreenControl: false,
      });
      gmapRef.current = gmap;

      new gmaps.Marker({
        position: restPos,
        map: gmap,
        title: restaurant.name,
        label: { text: "R", color: "#FFFFFF", fontWeight: "bold" },
      });

      gdestMarkerRef.current = new gmaps.Marker({
        position: destPos,
        map: gmap,
        title: userLocation ? "Your Live GPS Location" : destination.city,
        label: { text: "H", color: "#FFFFFF", fontWeight: "bold" },
      });

      griderMarkerRef.current = new gmaps.Marker({
        position: riderPos,
        map: gmap,
        title: partner.name,
        label: { text: "G", color: "#25211F", fontWeight: "bold" },
      });

      gfullLineRef.current = new gmaps.Polyline({
        path: [restPos, destPos],
        geodesic: true,
        strokeColor: "#F97316",
        strokeOpacity: 0.45,
        strokeWeight: 3,
        map: gmap,
      });

      gprogLineRef.current = new gmaps.Polyline({
        path: [restPos, riderPos],
        geodesic: true,
        strokeColor: isLivePartner ? "#16A34A" : "#F97316",
        strokeOpacity: 0.95,
        strokeWeight: 4,
        map: gmap,
      });

      const bounds = new gmaps.LatLngBounds();
      bounds.extend(restPos);
      bounds.extend(destPos);
      bounds.extend(riderPos);
      gmap.fitBounds(bounds, 48);
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [googleMapsKey, mapEngine]);

  useEffect(() => {
    if (mapEngine !== "google" || !gmapRef.current) return;
    const riderPos = { lat: partner.lat, lng: partner.lng };
    const restPos = { lat: restaurant.lat, lng: restaurant.lng };
    const destPos = {
      lat: userLocation ? userLocation.lat : destination.lat,
      lng: userLocation ? userLocation.lng : destination.lng,
    };
    griderMarkerRef.current?.setPosition(riderPos);
    gdestMarkerRef.current?.setPosition(destPos);
    gfullLineRef.current?.setPath([restPos, destPos]);
    gprogLineRef.current?.setPath([restPos, riderPos]);
    gprogLineRef.current?.setOptions({ strokeColor: isLivePartner ? "#16A34A" : "#F97316" });
  }, [
    mapEngine,
    isLivePartner,
    partner.lat,
    partner.lng,
    restaurant.lat,
    restaurant.lng,
    destination.lat,
    destination.lng,
    userLocation,
  ]);

  useEffect(() => {
    if (mapEngine !== "leaflet") return;
    if (!containerRef.current || mapRef.current) return;

    const map = L.map(containerRef.current, {
      zoomControl: true,
      scrollWheelZoom: true,
      attributionControl: true,
    });
    mapRef.current = map;

    const tileLayer = L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      attribution:
        '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a> contributors',
    });
    tileLayer.on("tileerror", () => setTileError(true));
    tileLayer.addTo(map);

    // Full route dashed line
    fullRouteLineRef.current = L.polyline([restLatLng, effectiveDestLatLng], {
      color: "#F97316",
      weight: 3,
      opacity: 0.45,
      dashArray: "7 8",
    }).addTo(map);

    // Completed segment highlight
    progressLineRef.current = L.polyline([restLatLng, riderLatLng], {
      color: isLivePartner ? "#16A34A" : "#F97316",
      weight: 4,
      opacity: 0.95,
    }).addTo(map);

    // Restaurant marker (#F97316)
    L.marker(restLatLng, {
      icon: makePinIcon("R", "#F97316", "#FFFFFF", "#FFFFFF"),
      title: restaurant.name,
    })
      .addTo(map)
      .bindPopup(
        `<strong>${restaurant.name}</strong><br/><span style="color:#635953;">Restaurant • ${restaurant.city}</span>`
      );

    // Customer destination marker (#25211F or #2563EB when real GPS active)
    destMarkerRef.current = L.marker(effectiveDestLatLng, {
      icon: makePinIcon("H", userLocation ? "#2563EB" : "#25211F", "#FFFFFF", "#FFFFFF"),
      title: userLocation
        ? "Your Live GPS Location"
        : destination.address || `${destination.city} Center (Approx.)`,
    })
      .addTo(map)
      .bindPopup(
        userLocation
          ? `<strong>Your Live GPS Location</strong><br/><span style="color:#635953;">Accuracy: ±${Math.round(
              userLocation.accuracy ?? 0
            )}m</span>`
          : `<strong>Delivery Destination</strong><br/><span style="color:#635953;">${
              destination.is_city_center_approx ? "Approx. city center • " : ""
            }${destination.city}</span>`
      );

    // Delivery partner marker
    riderMarkerRef.current = L.marker(riderLatLng, {
      icon: makePinIcon(
        "G",
        isLivePartner ? "#16A34A" : "#F5C46A",
        isLivePartner ? "#FFFFFF" : "#25211F",
        isLivePartner ? "#FFFFFF" : "#25211F",
        isLivePartner || status === "OUT_FOR_DELIVERY"
      ),
      title: isLivePartner ? `${partner.name} (Live GPS)` : `${partner.name} (Simulated)`,
      zIndexOffset: 500,
    })
      .addTo(map)
      .bindPopup(
        `<strong>${partner.name}</strong><br/><span style="color:#635953;">${partner.vehicle} • ${
          isLivePartner ? "Live GPS" : "Simulated position"
        }</span>`
      );

    const bounds = L.latLngBounds([restLatLng, effectiveDestLatLng]);
    if (bounds.isValid()) {
      map.fitBounds(bounds.pad(0.28), { maxZoom: 15 });
    } else {
      map.setView(restLatLng, 13);
    }

    return () => {
      map.remove();
      mapRef.current = null;
      riderMarkerRef.current = null;
      destMarkerRef.current = null;
      accuracyCircleRef.current = null;
      fullRouteLineRef.current = null;
      progressLineRef.current = null;
    };
    // Initialize map once per mount; coordinates update smoothly below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mapEngine]);

  useEffect(() => {
    const marker = riderMarkerRef.current;
    const progressLine = progressLineRef.current;
    if (!marker || !progressLine) return;

    marker.setLatLng([partner.lat, partner.lng]);
    marker.setIcon(
      makePinIcon(
        "G",
        isLivePartner ? "#16A34A" : "#F5C46A",
        isLivePartner ? "#FFFFFF" : "#25211F",
        isLivePartner ? "#FFFFFF" : "#25211F",
        isLivePartner || status === "OUT_FOR_DELIVERY"
      )
    );
    marker.setPopupContent(
      `<strong>${partner.name}</strong><br/><span style="color:#635953;">${partner.vehicle} • ${
        isLivePartner
          ? `Live GPS${partner.speed_kmh != null ? ` • ${partner.speed_kmh.toFixed(1)} km/h` : ""}`
          : "Simulated position"
      }</span>`
    );
    progressLine.setStyle({ color: isLivePartner ? "#16A34A" : "#F97316" });
    progressLine.setLatLngs([
      [restaurant.lat, restaurant.lng],
      [partner.lat, partner.lng],
    ]);
  }, [
    isLivePartner,
    partner.lat,
    partner.lng,
    partner.name,
    partner.speed_kmh,
    partner.vehicle,
    restaurant.lat,
    restaurant.lng,
    status,
  ]);

  useEffect(() => {
    const map = mapRef.current;
    const destMarker = destMarkerRef.current;
    const fullRouteLine = fullRouteLineRef.current;
    if (!map || !destMarker || !fullRouteLine) return;

    const nextDest: [number, number] = userLocation
      ? [userLocation.lat, userLocation.lng]
      : [destination.lat, destination.lng];

    destMarker.setLatLng(nextDest);
    destMarker.setIcon(
      makePinIcon("H", userLocation ? "#2563EB" : "#25211F", "#FFFFFF", "#FFFFFF")
    );
    destMarker.setPopupContent(
      userLocation
        ? `<strong>Your Live GPS Location</strong><br/><span style="color:#635953;">${userLocation.lat.toFixed(
            5
          )}, ${userLocation.lng.toFixed(5)}${
            userLocation.accuracy != null ? ` • ±${Math.round(userLocation.accuracy)}m` : ""
          }</span>`
        : `<strong>Delivery Destination</strong><br/><span style="color:#635953;">${
            destination.is_city_center_approx ? "Approx. city center • " : ""
          }${destination.city}</span>`
    );
    fullRouteLine.setLatLngs([[restaurant.lat, restaurant.lng], nextDest]);

    if (userLocation && userLocation.accuracy && userLocation.accuracy > 0) {
      if (accuracyCircleRef.current) {
        accuracyCircleRef.current.setLatLng(nextDest);
        accuracyCircleRef.current.setRadius(userLocation.accuracy);
      } else {
        accuracyCircleRef.current = L.circle(nextDest, {
          radius: userLocation.accuracy,
          color: "#2563EB",
          fillColor: "#3B82F6",
          fillOpacity: 0.14,
          weight: 1.5,
        }).addTo(map);
      }
    } else if (accuracyCircleRef.current) {
      accuracyCircleRef.current.remove();
      accuracyCircleRef.current = null;
    }
  }, [
    destination.city,
    destination.is_city_center_approx,
    destination.lat,
    destination.lng,
    restaurant.lat,
    restaurant.lng,
    userLocation,
  ]);

  const handleRecenter = () => {
    const nextDest: [number, number] = userLocation
      ? [userLocation.lat, userLocation.lng]
      : [destination.lat, destination.lng];
    if (mapEngine === "google" && gmapRef.current) {
      const gmaps = (window as unknown as { google?: { maps?: any } }).google?.maps;
      if (gmaps) {
        const bounds = new gmaps.LatLngBounds();
        bounds.extend({ lat: restaurant.lat, lng: restaurant.lng });
        bounds.extend({ lat: nextDest[0], lng: nextDest[1] });
        bounds.extend({ lat: partner.lat, lng: partner.lng });
        gmapRef.current.fitBounds(bounds, 48);
        return;
      }
    }
    const map = mapRef.current;
    if (!map) return;
    const bounds = L.latLngBounds([
      [restaurant.lat, restaurant.lng],
      nextDest,
      [partner.lat, partner.lng],
    ]);
    if (bounds.isValid()) {
      map.fitBounds(bounds.pad(0.28), { maxZoom: 15 });
    }
  };

  return (
    <div className="relative overflow-hidden rounded-3xl border border-ink-200/80 bg-cream-100 shadow-sm shadow-ink/5">
      {mapEngine === "google" ? (
        <div
          ref={gmapsContainerRef}
          className="h-[320px] w-full sm:h-[380px]"
          aria-label={isLivePartner ? "Live GPS delivery tracking map" : "Delivery tracking map"}
        />
      ) : (
        <div
          ref={containerRef}
          className="h-[320px] w-full sm:h-[380px]"
          aria-label={isLivePartner ? "Live GPS delivery tracking map" : "Delivery tracking map"}
        />
      )}

      {/* Legend + live/simulated indicator overlay */}
      <div className="pointer-events-none absolute left-3 top-3 z-[400] flex flex-wrap items-center gap-2">
        {isLivePartner ? (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-300 bg-emerald-50/95 px-3 py-1 text-[11px] font-bold text-emerald-800 shadow-sm backdrop-blur">
            <span className="h-2 w-2 animate-pulse rounded-full bg-emerald-500" />
            Live Rider GPS Active
          </span>
        ) : (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-magic-border bg-magic-soft/95 px-3 py-1 text-[11px] font-bold text-ink shadow-sm backdrop-blur">
            <Navigation className="h-3 w-3 text-brand-600" />
            Simulated Rider (No Rider GPS)
          </span>
        )}
        {userLocation ? (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-blue-200 bg-blue-50/95 px-3 py-1 text-[11px] font-bold text-blue-800 shadow-sm backdrop-blur">
            <span className="h-2 w-2 rounded-full bg-blue-500" />
            Your GPS Live
          </span>
        ) : null}
      </div>

      <button
        type="button"
        onClick={handleRecenter}
        className="absolute right-3 top-3 z-[400] inline-flex items-center gap-1.5 rounded-full border border-ink-200 bg-white/95 px-3 py-1.5 text-xs font-semibold text-ink shadow-sm transition hover:border-brand-400 hover:text-brand-600"
        aria-label="Re-center map"
      >
        <LocateFixed className="h-3.5 w-3.5" />
        Re-center
      </button>

      {tileError ? (
        <div className="border-t border-magic-border bg-magic-soft px-4 py-2 text-xs font-medium text-ink-700">
          Map tiles could not load (offline or blocked). Showing coordinates below:{" "}
          <span className="tabular-nums">
            {partner.lat.toFixed(4)}, {partner.lng.toFixed(4)}
          </span>
        </div>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-ink-200/80 bg-white px-4 py-2.5 text-xs text-ink-600">
        <div className="flex flex-wrap items-center gap-4">
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block h-2.5 w-2.5 rounded-full bg-brand-500" />
            Restaurant
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span
              className={`inline-block h-2.5 w-2.5 rounded-full ${
                isLivePartner ? "bg-emerald-600" : "border border-ink bg-magic"
              }`}
            />
            {isLivePartner ? "Rider (Live GPS)" : "Rider (Simulated)"}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <MapPin className={`h-3.5 w-3.5 ${userLocation ? "text-blue-600" : "text-ink"}`} />
            {userLocation
              ? "Your Live GPS"
              : `Destination ${destination.is_city_center_approx ? "(Approx. center)" : ""}`}
          </span>
        </div>
        <span className="text-[11px] font-medium tabular-nums text-ink-500">
          Progress: {Math.round(partner.progress_ratio * 100)}%
        </span>
      </div>
    </div>
  );
}
