/**
 * Driving directions through a route's stops, as Google Maps links.
 *
 * Built from the saved pins, never from the route's name: "route-09" is the
 * school's own label and Google has nothing to find under it.
 *
 * Google takes a start, an end and nine stops between them in one link, so a
 * longer route comes back as several, each starting where the last one ended.
 * https://developers.google.com/maps/documentation/urls/get-started
 */
export interface PinnedStop {
  sequenceNo: number;
  latitude: number;
  longitude: number;
}

export interface GoogleMapsLeg {
  /** Sequence numbers of the first and last stop this link covers. */
  from: number;
  to: number;
  href: string;
}

const STOPS_PER_LINK = 11;

export function googleMapsLegs(stops: readonly PinnedStop[]): GoogleMapsLeg[] {
  const at = (stop: PinnedStop) => `${stop.latitude},${stop.longitude}`;
  if (stops.length === 0) return [];
  if (stops.length === 1) {
    const [only] = stops;
    const query = new URLSearchParams({ api: '1', query: at(only) });
    return [
      {
        from: only.sequenceNo,
        to: only.sequenceNo,
        href: `https://www.google.com/maps/search/?${query}`,
      },
    ];
  }

  const legs: GoogleMapsLeg[] = [];
  for (let start = 0; start < stops.length - 1; start += STOPS_PER_LINK - 1) {
    const leg = stops.slice(start, start + STOPS_PER_LINK);
    const first = leg[0];
    const last = leg[leg.length - 1];
    const query = new URLSearchParams({
      api: '1',
      travelmode: 'driving',
      origin: at(first),
      destination: at(last),
    });
    if (leg.length > 2) query.set('waypoints', leg.slice(1, -1).map(at).join('|'));
    legs.push({
      from: first.sequenceNo,
      to: last.sequenceNo,
      href: `https://www.google.com/maps/dir/?${query}`,
    });
  }
  return legs;
}
