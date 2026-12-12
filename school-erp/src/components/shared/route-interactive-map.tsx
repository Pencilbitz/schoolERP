'use client';

import { useEffect, useRef, useState } from 'react';
import { Bus, Maximize2 } from '@/components/icon-set';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import 'leaflet/dist/leaflet.css';

export interface MapStop {
  id: string;
  name: string;
  sequenceNo: number;
  pickupTime: string | null;
  dropTime: string | null;
  landmark: string | null;
  latitude?: number | null;
  longitude?: number | null;
  riderCount?: number;
}

interface RouteInteractiveMapProps {
  stops: MapStop[];
  routeName: string;
  activeStopId?: string | null;
  onSelectStop?: (stopId: string) => void;
}

// Fallback base coordinates around Coimbatore if stop coords are missing
const DEFAULT_CENTER: [number, number] = [11.0168, 76.9558];

const SAMPLE_COORDS: [number, number][] = [
  [11.0050, 76.9420],
  [11.0120, 76.9510],
  [11.0180, 76.9580],
  [11.0260, 76.9660],
  [11.0340, 76.9740],
  [11.0410, 76.9820],
];

export function RouteInteractiveMap({
  stops,
  routeName,
  activeStopId,
  onSelectStop,
}: RouteInteractiveMapProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapInstanceRef = useRef<any>(null);
  const markersRef = useRef<Map<string, any>>(new Map());
  const polylineRef = useRef<any>(null);
  const busMarkerRef = useRef<any>(null);

  const [mapType, setMapType] = useState<'street' | 'satellite' | 'dark'>('street');
  const [isReady, setIsReady] = useState(false);

  // Derive coordinates for each stop
  const points = stops.map((stop, i) => {
    if (stop.latitude && stop.longitude) {
      return { lat: stop.latitude, lng: stop.longitude, stop };
    }
    const sample = SAMPLE_COORDS[i % SAMPLE_COORDS.length];
    return {
      lat: sample[0] + (i * 0.003),
      lng: sample[1] + (i * 0.004),
      stop,
    };
  });

  const coordinates: [number, number][] = points.map((p) => [p.lat, p.lng]);

  // Initialize Leaflet map
  useEffect(() => {
    if (!containerRef.current || mapInstanceRef.current) return;

    let isMounted = true;

    async function initMap() {
      const L = (await import('leaflet')).default;
      if (!isMounted || !containerRef.current) return;

      // Fix default Leaflet icon paths
      delete (L.Icon.Default.prototype as any)._getIconUrl;
      L.Icon.Default.mergeOptions({
        iconUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon.png',
        iconRetinaUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon-2x.png',
        shadowUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-shadow.png',
      });

      const initialCenter = coordinates.length > 0 ? coordinates[0] : DEFAULT_CENTER;

      const map = L.map(containerRef.current, {
        center: initialCenter,
        zoom: 13,
        zoomControl: false,
      });

      mapInstanceRef.current = map;
      setIsReady(true);
    }

    initMap();

    return () => {
      isMounted = false;
      if (mapInstanceRef.current) {
        mapInstanceRef.current.remove();
        mapInstanceRef.current = null;
      }
    };
  }, []);

  // Update tile layer when mapType changes
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map) return;

    let L: any;
    import('leaflet').then((module) => {
      L = module.default;

      // Remove existing tile layers
      map.eachLayer((layer: any) => {
        if (layer instanceof L.TileLayer) {
          map.removeLayer(layer);
        }
      });

      let tileUrl = 'https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png';
      let attribution = '&copy; OpenStreetMap &copy; CARTO';

      if (mapType === 'satellite') {
        tileUrl = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';
        attribution = 'Tiles &copy; Esri &mdash; Source: Esri, i-cubed, USDA, USGS, AEX, GeoEye, Getmapping, Aerogrid, IGN, IGP, UPR-EGP, and the GIS User Community';
      } else if (mapType === 'dark') {
        tileUrl = 'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png';
      }

      L.tileLayer(tileUrl, {
        attribution,
        maxZoom: 19,
        subdomains: 'abcd',
      }).addTo(map);
    });
  }, [mapType, isReady]);

  // Update markers, polyline path, and animated bus marker
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map || !isReady) return;

    import('leaflet').then((module) => {
      const L = module.default;

      // Clear existing markers & polyline
      markersRef.current.forEach((m) => map.removeLayer(m));
      markersRef.current.clear();

      if (polylineRef.current) {
        map.removeLayer(polylineRef.current);
        polylineRef.current = null;
      }
      if (busMarkerRef.current) {
        map.removeLayer(busMarkerRef.current);
        busMarkerRef.current = null;
      }

      if (coordinates.length === 0) return;

      // Draw Route Polyline
      const polyline = L.polyline(coordinates, {
        color: '#10b981',
        weight: 5,
        opacity: 0.85,
        dashArray: '8, 8',
        lineCap: 'round',
      }).addTo(map);

      polylineRef.current = polyline;

      // Fit map bounds
      map.fitBounds(polyline.getBounds(), { padding: [40, 40] });

      // Add stop markers
      points.forEach(({ lat, lng, stop }) => {
        const isActive = activeStopId === stop.id;

        const customIcon = L.divIcon({
          className: 'custom-stop-icon',
          html: `
            <div class="relative group cursor-pointer flex items-center justify-center">
              <div class="flex size-7 items-center justify-center rounded-full ${
                isActive ? 'bg-emerald-600 text-white ring-4 ring-emerald-400/40 scale-125' : 'bg-slate-900 text-white border-2 border-white'
              } shadow-lg font-mono text-[10px] font-extrabold transition-all duration-300">
                ${stop.sequenceNo}
              </div>
              <div class="absolute -bottom-6 whitespace-nowrap px-2 py-0.5 rounded-md bg-slate-900/90 text-white text-[9px] font-semibold opacity-90 shadow-md">
                ${stop.name}
              </div>
            </div>
          `,
          iconSize: [28, 28],
          iconAnchor: [14, 14],
        });

        const marker = L.marker([lat, lng], { icon: customIcon }).addTo(map);

        const popupContent = `
          <div style="font-family: sans-serif; font-size: 11px; padding: 4px;">
            <div style="font-weight: 800; font-size: 12px; color: #0f172a; margin-bottom: 2px;">
              Stop ${stop.sequenceNo}: ${stop.name}
            </div>
            ${stop.landmark ? `<div style="color: #64748b; font-style: italic; margin-bottom: 4px;">${stop.landmark}</div>` : ''}
            <div style="display: flex; gap: 8px; font-family: monospace; color: #047857; font-weight: 700; margin-top: 4px;">
              <span>Pickup: ${stop.pickupTime || '—'}</span>
              <span>Drop: ${stop.dropTime || '—'}</span>
            </div>
          </div>
        `;

        marker.bindPopup(popupContent);

        if (onSelectStop) {
          marker.on('click', () => onSelectStop(stop.id));
        }

        markersRef.current.set(stop.id, marker);
      });

      // Animated Bus Marker along the route
      if (coordinates.length >= 2) {
        const busIcon = L.divIcon({
          className: 'custom-bus-icon',
          html: `
            <div class="flex size-9 items-center justify-center rounded-full bg-amber-500 text-white shadow-xl ring-4 ring-amber-400/40 animate-pulse">
              <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M8 6v6"/><path d="M16 6v6"/><path d="M2 12h20"/><path d="M18 18h2"/><path d="M4 18h2"/><path d="M4 6h16a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2z"/></svg>
            </div>
          `,
          iconSize: [36, 36],
          iconAnchor: [18, 18],
        });

        const busMarker = L.marker(coordinates[0], { icon: busIcon }).addTo(map);
        busMarkerRef.current = busMarker;

        // Animate bus position along points
        let step = 0;
        const interval = setInterval(() => {
          step = (step + 1) % coordinates.length;
          busMarker.setLatLng(coordinates[step]);
        }, 3500);

        return () => clearInterval(interval);
      }
    });
  }, [stops, activeStopId, isReady]);

  const handleFitBounds = () => {
    const map = mapInstanceRef.current;
    if (!map || coordinates.length === 0) return;
    import('leaflet').then((module) => {
      const L = module.default;
      const bounds = L.latLngBounds(coordinates);
      map.fitBounds(bounds, { padding: [40, 40] });
    });
  };

  return (
    <div className="relative w-full h-full min-h-[550px] rounded-2xl overflow-hidden border border-border shadow-xs bg-slate-100 dark:bg-slate-950">
      {/* Map Container */}
      <div ref={containerRef} className="w-full h-full min-h-[550px] z-10" />

      {/* Top HUD Controls */}
      <div className="absolute top-4 right-4 z-20 flex items-center gap-1.5 bg-white/90 dark:bg-card/90 backdrop-blur-md p-1.5 rounded-xl border border-border/80 shadow-md">
        <button
          type="button"
          onClick={() => setMapType('street')}
          className={cn(
            'px-2.5 py-1 rounded-lg text-[10px] font-extrabold transition-all',
            mapType === 'street'
              ? 'bg-blue-600 text-white shadow-xs'
              : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
          )}
        >
          Street
        </button>
        <button
          type="button"
          onClick={() => setMapType('satellite')}
          className={cn(
            'px-2.5 py-1 rounded-lg text-[10px] font-extrabold transition-all',
            mapType === 'satellite'
              ? 'bg-emerald-600 text-white shadow-xs'
              : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
          )}
        >
          Satellite
        </button>
        <button
          type="button"
          onClick={() => setMapType('dark')}
          className={cn(
            'px-2.5 py-1 rounded-lg text-[10px] font-extrabold transition-all',
            mapType === 'dark'
              ? 'bg-slate-900 text-white shadow-xs'
              : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
          )}
        >
          Dark
        </button>
      </div>

      {/* Bottom Floating Control Panel */}
      <div className="absolute bottom-4 left-4 z-20 flex items-center gap-2 bg-slate-900/90 text-white backdrop-blur-md px-3 py-2 rounded-xl border border-slate-700/80 shadow-xl text-xs font-semibold">
        <Bus className="size-4 text-amber-400 animate-pulse" />
        <span>{routeName}</span>
        <span className="text-slate-500">•</span>
        <span className="text-[10px] font-mono text-emerald-400">{stops.length} Stops</span>
      </div>

      {/* Bottom Right Control HUD */}
      <div className="absolute bottom-4 right-4 z-20 flex items-center gap-1.5">
        <Button
          variant="secondary"
          size="icon"
          className="size-8 rounded-xl bg-white/90 dark:bg-card/90 shadow-md border border-border"
          onClick={handleFitBounds}
          title="Fit Route Bounds"
        >
          <Maximize2 className="size-3.5" />
        </Button>
      </div>
    </div>
  );
}
