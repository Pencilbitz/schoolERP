'use client';

import { Check, Crosshair, Loader2, MapPin, Search, X } from '@/components/icon-set';
import { useEffect, useRef, useState } from 'react';

/* eslint-disable @typescript-eslint/no-explicit-any -- Leaflet is loaded at
   runtime and ships no types here; the same holds in route-interactive-map. */

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import 'leaflet/dist/leaflet.css';

export interface StopPoint {
  latitude: number;
  longitude: number;
  /** What the place is called where it was found, offered as the stop's name. */
  label?: string;
}

interface StopMapPickerProps {
  /** Where the pin starts, if this stop already has one. */
  value: StopPoint | null;
  onPick: (point: StopPoint) => void;
  onClear: () => void;
  onClose: () => void;
}

interface SearchHit {
  label: string;
  lat: number;
  lon: number;
}

/** Coimbatore, because a map has to open somewhere and the school is there. */
const DEFAULT_CENTRE: [number, number] = [11.0168, 76.9558];

/**
 * Find a place, drop a pin, keep the numbers.
 *
 * ── Why a search box and not just a map ───────────────────────────────────
 * Nobody knows a stop by its latitude. They know it by "Ukkadam bus stand",
 * and the job of this control is to turn the name somebody already has into
 * the pair of numbers the map needs — so the search is the primary control and
 * clicking the map is the fallback for a place with no name on it, which is
 * most school pick-up points.
 *
 * Geocoding goes to OpenStreetMap's Nominatim: no key, and it is the search
 * behind the tiles this product already draws. It is rate-limited to roughly a
 * request a second, so the box searches on submit rather than on every
 * keystroke — a type-ahead here would be throttled into uselessness within a
 * sentence.
 */
export function StopMapPicker({ value, onPick, onClear, onClose }: StopMapPickerProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<any>(null);
  const markerRef = useRef<any>(null);
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [hits, setHits] = useState<SearchHit[] | null>(null);
  const [point, setPoint] = useState<StopPoint | null>(value);

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    let live = true;

    (async () => {
      const L = (await import('leaflet')).default;
      if (!live || !containerRef.current) return;

      delete (L.Icon.Default.prototype as any)._getIconUrl;
      L.Icon.Default.mergeOptions({
        iconUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon.png',
        iconRetinaUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon-2x.png',
        shadowUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-shadow.png',
      });

      const start: [number, number] = value
        ? [value.latitude, value.longitude]
        : DEFAULT_CENTRE;

      const map = L.map(containerRef.current, { center: start, zoom: value ? 16 : 13 });
      L.tileLayer('https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png', {
        attribution: '&copy; OpenStreetMap &copy; CARTO',
        subdomains: 'abcd',
        maxZoom: 19,
      }).addTo(map);

      if (value) markerRef.current = L.marker(start, { draggable: true }).addTo(map);

      const place = (lat: number, lng: number) => {
        const next = { latitude: Number(lat.toFixed(6)), longitude: Number(lng.toFixed(6)) };
        setPoint(next);
        if (markerRef.current) markerRef.current.setLatLng([lat, lng]);
        else {
          markerRef.current = L.marker([lat, lng], { draggable: true }).addTo(map);
          markerRef.current.on('dragend', () => {
            const position = markerRef.current.getLatLng();
            place(position.lat, position.lng);
          });
        }
      };

      map.on('click', (event: any) => place(event.latlng.lat, event.latlng.lng));
      if (markerRef.current) {
        markerRef.current.on('dragend', () => {
          const position = markerRef.current.getLatLng();
          place(position.lat, position.lng);
        });
      }

      mapRef.current = map;
      // The panel opens inside a dialog that is still animating; Leaflet sizes
      // itself against a box that has not finished moving and draws the tiles
      // half off. One nudge after the animation settles is all it needs.
      setTimeout(() => map.invalidateSize(), 250);
    })();

    return () => {
      live = false;
      if (mapRef.current) {
        mapRef.current.remove();
        mapRef.current = null;
        markerRef.current = null;
      }
    };
    // Mount once: `value` is the starting pin, and re-running would fight the
    // marker the person is dragging.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /**
   * Deliberately not a `<form>`.
   *
   * This panel opens inside the Add Route form, and a nested form is both
   * invalid HTML and a trap: React warns, and Enter in the search box submits
   * the OUTER form — so looking up a place would create the route.
   */
  const search = async () => {
    const term = query.trim();
    if (term.length < 3) return;

    setSearching(true);
    setHits(null);
    try {
      const url = new URL('https://nominatim.openstreetmap.org/search');
      url.searchParams.set('format', 'json');
      url.searchParams.set('limit', '6');
      url.searchParams.set('q', term);

      const response = await fetch(url, { headers: { Accept: 'application/json' } });
      const found = response.ok ? await response.json() : [];
      setHits(
        (found as { display_name: string; lat: string; lon: string }[]).map((row) => ({
          label: row.display_name,
          lat: Number(row.lat),
          lon: Number(row.lon),
        })),
      );
    } catch {
      // Offline, blocked, or rate-limited. An empty result and the map are
      // still a usable answer, so this is not raised as an error.
      setHits([]);
    } finally {
      setSearching(false);
    }
  };

  const goTo = (hit: SearchHit) => {
    const next = {
      latitude: Number(hit.lat.toFixed(6)),
      longitude: Number(hit.lon.toFixed(6)),
      label: hit.label.split(',')[0],
    };
    setPoint(next);
    setHits(null);

    (async () => {
      const L = (await import('leaflet')).default;
      const map = mapRef.current;
      if (!map) return;
      map.setView([hit.lat, hit.lon], 16);
      if (markerRef.current) markerRef.current.setLatLng([hit.lat, hit.lon]);
      else markerRef.current = L.marker([hit.lat, hit.lon], { draggable: true }).addTo(map);
    })();
  };

  return (
    <div className="rounded-xl border border-border/80 bg-muted/10 p-3 space-y-2.5">
      <div className="flex items-center gap-2">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground pointer-events-none" />
          <Input
            value={query}
            data-place-search
            aria-label="Search for a place"
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== 'Enter') return;
              // Enter here means "find this place", never "create the route".
              event.preventDefault();
              event.stopPropagation();
              void search();
            }}
            placeholder="Search a place — “Ukkadam bus stand, Coimbatore”"
            className="h-9 pl-9 text-xs rounded-lg border-border/70"
          />
        </div>
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => void search()}
          disabled={searching || query.trim().length < 3}
          className="h-9 text-xs font-semibold rounded-lg px-3"
        >
          {searching ? <Loader2 className="size-3.5 animate-spin" /> : 'Find'}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          onClick={onClose}
          className="h-9 w-9 p-0 rounded-lg"
          aria-label="Close the map"
        >
          <X className="size-4" />
        </Button>
      </div>

      {hits !== null && (
        <div className="rounded-none border border-border/70 bg-card divide-y divide-border/60 max-h-40 overflow-y-auto">
          {hits.length === 0 ? (
            <p className="px-3 py-2.5 text-[11px] text-muted-foreground">
              Nothing found. Click the map to drop the pin where the bus actually stops.
            </p>
          ) : (
            hits.map((hit) => (
              <button
                key={`${hit.lat},${hit.lon}`}
                type="button"
                onClick={() => goTo(hit)}
                className="w-full text-left px-3 py-2 text-[11px] hover:bg-muted/40 transition-colors flex items-start gap-2"
              >
                <MapPin className="size-3.5 shrink-0 text-emerald-600 mt-0.5" />
                <span className="truncate">{hit.label}</span>
              </button>
            ))
          )}
        </div>
      )}

      <div
        ref={containerRef}
        className="h-[260px] w-full rounded-lg overflow-hidden border border-border/70 z-0"
      />

      <div className="flex flex-wrap items-center justify-between gap-2">
        <p
          className={cn(
            'text-[11px] font-mono',
            point ? 'text-foreground' : 'text-muted-foreground',
          )}
        >
          {point
            ? `${point.latitude}, ${point.longitude}`
            : 'Click the map, or search, to place the pin'}
        </p>

        <div className="flex items-center gap-2">
          {value && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => {
                setPoint(null);
                onClear();
              }}
              className="h-8 text-[11px] font-semibold rounded-lg text-muted-foreground"
            >
              <Crosshair className="size-3.5 mr-1" />
              Clear pin
            </Button>
          )}
          <Button
            type="button"
            size="sm"
            disabled={!point}
            onClick={() => {
              if (point) onPick(point);
            }}
            className="h-8 text-[11px] font-semibold rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white gap-1.5"
          >
            <Check className="size-3.5" />
            Use this location
          </Button>
        </div>
      </div>
    </div>
  );
}
