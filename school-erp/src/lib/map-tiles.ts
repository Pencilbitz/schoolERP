/**
 * Which map pictures ("tiles") a Leaflet map draws, in one place.
 *
 * CARTO stamps "API KEY REQUIRED" across every tile requested without a key,
 * and still answers 200, so the map looks broken and nothing reports an error.
 * With `NEXT_PUBLIC_CARTO_KEY` set the maps are CARTO's; without it they come
 * from providers that need no key, so a missing key never spoils the map.
 *
 * The setting is the key on its own, not a tile address. Keys are free:
 * https://carto.com/basemaps/apikey/. It reaches the browser by design, so
 * limit it to the school's own addresses in CARTO's dashboard.
 */

export type MapStyle = 'street' | 'satellite' | 'dark';

export interface MapTiles {
  url: string;
  options: {
    attribution: string;
    maxZoom: number;
    /** Deepest zoom the provider draws. Past it Leaflet enlarges the last one. */
    maxNativeZoom?: number;
  };
}

const MAX_ZOOM = 19;

const OSM_CREDIT =
  '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';
const CARTO_CREDIT = `${OSM_CREDIT}, &copy; <a href="https://carto.com/attributions">CARTO</a>`;

export function mapTiles(
  style: MapStyle,
  // Written out in full: Next.js only inlines a literal `process.env.X`.
  cartoKey: string | undefined = process.env.NEXT_PUBLIC_CARTO_KEY,
): MapTiles {
  if (style === 'satellite') {
    return {
      url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
      options: {
        attribution:
          'Tiles &copy; Esri &mdash; Source: Esri, i-cubed, USDA, USGS, AEX, GeoEye, Getmapping, Aerogrid, IGN, IGP, UPR-EGP, and the GIS User Community',
        maxZoom: MAX_ZOOM,
      },
    };
  }

  const key = cartoKey?.trim();
  if (key) {
    const path = style === 'dark' ? 'dark_all' : 'rastertiles/voyager';
    return {
      url: `https://basemaps.cartocdn.com/${path}/{z}/{x}/{y}{r}.png?key=${encodeURIComponent(key)}`,
      options: { attribution: CARTO_CREDIT, maxZoom: MAX_ZOOM },
    };
  }

  if (style === 'dark') {
    return {
      url: 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}',
      options: {
        attribution: 'Tiles &copy; Esri &mdash; Esri, HERE, Garmin, &copy; OpenStreetMap contributors',
        maxZoom: MAX_ZOOM,
        maxNativeZoom: 16,
      },
    };
  }

  return {
    url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
    options: { attribution: OSM_CREDIT, maxZoom: MAX_ZOOM },
  };
}
