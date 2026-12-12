'use client';

import { useState, useMemo } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  Search,
  Plus,
  Edit2,
  MapPin,
  Trash2,
  Loader2,
  RefreshCw,
  Route as RouteIcon,
  LayoutGrid,
  List,
  Users,
  Bus,
  ArrowRight,
  AlertCircle,
  MoreVertical,
} from '@/components/icon-set';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogSection,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  createRouteWithStops,
  removeRoute,
  updateRouteDetails,
} from '@/features/transport/actions';
import {
  MIN_STOPS_PER_ROUTE,
  readStopList,
  stopNameKey,
} from '@/features/transport/stop-rules';
import dynamic from 'next/dynamic';
import { toast } from 'sonner';
import { useTransition } from '@/hooks/use-transition';
import { cn } from '@/lib/utils';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { CopyRoutesDialog } from './copy-routes-dialog';
import { notifyActionFailure } from '@/components/feedback/notice';
import {
  EMPTY_CREW,
  TRIP_LABEL,
  readCrew,
  tripsRun,
  type RouteCrewState,
} from '@/features/transport/route-crew';
import {
  RouteCrewDialog,
  describeCrew,
  type CrewNames,
  type VehicleOption,
} from '@/features/transport/route-crew-dialog';

/**
 * Leaflet and its stylesheet are a couple of hundred kilobytes, and most
 * routes are typed without ever opening a map — so the picker arrives only
 * when somebody asks a row for one.
 */
const StopMapPicker = dynamic(
  () => import('@/features/transport/stop-map-picker').then((mod) => mod.StopMapPicker),
  {
    ssr: false,
    loading: () => (
      <div className="h-[340px] rounded-xl border border-border/80 bg-muted/10 flex items-center justify-center gap-2">
        <Loader2 className="size-4 animate-spin text-emerald-600" />
        <span className="text-xs text-muted-foreground font-semibold">Loading the map…</span>
      </div>
    ),
  }
);

interface RouteLoadRow {
  route_id: string;
  route_name: string;
  code: string | null;
  direction: 'pickup' | 'drop' | 'both';
  is_active: boolean;
  stops: number;
  riders: number;
  capacity: number | null;
  seats_free: number | null;
  registration_no: string | null;
  driver_name: string | null;
  driver_phone: string | null;
  vehicle_id?: string | null;
  driver_id?: string | null;
  attendant_id?: string | null;
}

/**
 * What the add dialog opens with.
 *
 * `MIN_STOPS_PER_ROUTE` rows, not one: the form should look like the rule it
 * enforces, so somebody meets "a route has three stops" as a shape to fill in
 * rather than as a refusal after they have typed one and pressed Save.
 */
const EMPTY_STOP_ROWS: StopDraft[] = Array.from({ length: MIN_STOPS_PER_ROUTE }, () => ({
  name: '',
}));

interface StopDraft {
  name: string;
  latitude?: number | null;
  longitude?: number | null;
}

interface RoutesManagerProps {
  routes: RouteLoadRow[];
  /** Each route's bus and crew, per trip and on the route row, by route id. */
  crew: Record<string, RouteCrewState>;
  crewNames: CrewNames;
  vehicleOptions: VehicleOption[];
  driverOptions: { label: string; value: string }[];
  attendantOptions: { label: string; value: string }[];
  canEdit: boolean;
  /** 0551: the other years a yard can be copied from. Empty hides the button. */
  copyYears: { id: string; name: string }[];
  currentYearName: string;
}

export function RoutesManager({
  routes,
  crew,
  crewNames,
  vehicleOptions,
  driverOptions,
  attendantOptions,
  canEdit,
  copyYears,
  currentYearName,
}: RoutesManagerProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  const [searchQuery, setSearchQuery] = useState('');
  const [viewMode, setViewMode] = useState<'grid' | 'table'>('grid');

  const [addDialogOpen, setAddDialogOpen] = useState(false);
  const [editDialogOpen, setEditDialogOpen] = useState(false);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [selectedRoute, setSelectedRoute] = useState<RouteLoadRow | null>(null);

  /*
   * The bus & crew popup. The route it is for outlives `crewOpen` so the close
   * animation has something to draw, and `crewKey` remounts it on each opening
   * so it starts from the crew the route has NOW, not from the last visit.
   */
  const [crewRoute, setCrewRoute] = useState<RouteLoadRow | null>(null);
  const [crewOpen, setCrewOpen] = useState(false);
  const [crewKey, setCrewKey] = useState(0);

  const crewFor = (route: RouteLoadRow): RouteCrewState =>
    crew[route.route_id] ?? { runs: tripsRun(route.direction), trips: {}, route: EMPTY_CREW };

  const handleOpenCrew = (route: RouteLoadRow) => {
    setCrewRoute(route);
    setCrewKey((key) => key + 1);
    setCrewOpen(true);
  };

  // Form states
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [vehicleId, setVehicleId] = useState('');
  const [driverId, setDriverId] = useState('');
  const [direction, setDirection] = useState<'pickup' | 'drop' | 'both'>('both');
  const [isActive, setIsActive] = useState(true);

  /**
   * Dynamic Stops state for Add New Route modal.
   *
   * A stop is a name and, optionally, where it is. The coordinates are
   * optional on purpose: a school types its route in one sitting and puts the
   * stops on the map later, and a form that demands a pin before it will save
   * a name is a form people fill in with zeros.
   */
  const [stops, setStops] = useState<StopDraft[]>(EMPTY_STOP_ROWS);
  /** Which stop row has the map panel open. Only one at a time. */
  const [mapRow, setMapRow] = useState<number | null>(null);

  // Filter routes based on search query
  const filteredRoutes = useMemo(() => {
    return routes.filter((r) => {
      const q = searchQuery.toLowerCase();
      return (
        r.route_name.toLowerCase().includes(q) ||
        (r.code || '').toLowerCase().includes(q)
      );
    });
  }, [routes, searchQuery]);

  const handleOpenAdd = () => {
    setName('');
    setCode('');
    setVehicleId('');
    setDriverId('');
    setDirection('both');
    setIsActive(true);
    setStops(EMPTY_STOP_ROWS);
    setMapRow(null);
    setAddDialogOpen(true);
  };

  const handleAddStop = () => {
    setStops((prev) => [...prev, { name: '' }]);
  };

  const handleRemoveStop = (index: number) => {
    setMapRow(null);
    setStops((prev) => {
      if (prev.length <= 1) return [{ name: '' }];
      return prev.filter((_, i) => i !== index);
    });
  };

  const handleStopChange = (index: number, value: string) => {
    setStops((prev) => {
      const updated = [...prev];
      updated[index] = { ...updated[index], name: value };
      return updated;
    });
  };

  /** The pin from the map, and the place's own name if the row is still blank. */
  const handleStopPin = (
    index: number,
    point: { latitude: number; longitude: number; label?: string } | null,
  ) => {
    setStops((prev) => {
      const updated = [...prev];
      const row = updated[index];
      updated[index] = point
        ? {
            name: row.name.trim() || point.label || row.name,
            latitude: point.latitude,
            longitude: point.longitude,
          }
        : { name: row.name, latitude: null, longitude: null };
      return updated;
    });
  };

  /*
   * The stop list judged as you type, by the very function the server uses.
   * Finding out about a duplicate or a short route only after pressing Save is
   * the version of this that made people retype the whole dialog.
   */
  const stopProblem = useMemo(() => {
    const verdict = readStopList(stops);
    return 'error' in verdict ? verdict.error : null;
  }, [stops]);

  /** Which rows repeat a name above them, so the guilty field can say so. */
  const duplicateRows = useMemo(() => {
    const seen = new Map<string, number>();
    const flagged = new Set<number>();
    stops.forEach((stop, index) => {
      const key = stopNameKey(stop.name);
      if (!key) return;
      if (seen.has(key)) flagged.add(index);
      else seen.set(key, index);
    });
    return flagged;
  }, [stops]);

  // The bus and crew are not on this dialog: they have their own (Crew).
  const handleOpenEdit = (route: RouteLoadRow) => {
    setSelectedRoute(route);
    setName(route.route_name);
    setCode(route.code || '');
    setDirection(route.direction);
    setIsActive(route.is_active);
    setEditDialogOpen(true);
  };

  const handleOpenDelete = (route: RouteLoadRow) => {
    setSelectedRoute(route);
    setDeleteDialogOpen(true);
  };

  const handleAddSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      toast.error('Route name is required');
      return;
    }
    // The server says the same thing; saying it here saves a round trip and
    // keeps the typed dialog open with the offending row still marked.
    if (stopProblem) {
      toast.error(stopProblem);
      return;
    }

    startTransition(async () => {
      const res = await createRouteWithStops(
        {
          name,
          code: code || null,
          vehicle_id: vehicleId || null,
          driver_id: driverId || null,
          direction,
          is_active: isActive,
        },
        // The typed names, in the order they were typed — the action numbers
        // them and drops the blanks.
        stops.map((stop) => ({
          name: stop.name,
          latitude: stop.latitude ?? null,
          longitude: stop.longitude ?? null,
        }))
      );

      if (res.ok) {
        toast.success('Route created.');
        setAddDialogOpen(false);
        router.refresh();
      } else {
        notifyActionFailure(res, { title: 'Could not create route.' });
      }
    });
  };

  const handleEditSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedRoute) return;
    if (!name.trim()) {
      toast.error('Route name is required');
      return;
    }

    startTransition(async () => {
      const res = await updateRouteDetails(selectedRoute.route_id, {
        name,
        code: code || null,
        direction,
        is_active: isActive,
      });

      if (res.ok) {
        toast.success('Route updated.');
        setEditDialogOpen(false);
        router.refresh();
      } else {
        notifyActionFailure(res, { title: 'Could not update route.' });
      }
    });
  };

  /*
   * Awaited, not handed to a transition: ConfirmDialog keeps its button busy
   * until this resolves and closes itself after, so returning early closed the
   * dialog before the delete had finished.
   */
  const handleDeleteConfirm = async () => {
    if (!selectedRoute) return;
    const res = await removeRoute(selectedRoute.route_id);
    if (res.ok) {
      toast.success('Route deleted.');
      router.refresh();
    } else {
      notifyActionFailure(res, { title: 'Could not delete route.' });
    }
  };

  return (
    <div className="space-y-6">
      {/* Search & Actions Control Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 p-4 border border-border/80 bg-card rounded-none shadow-xs">
        <div className="relative flex-1 max-w-md">
          <Search className="absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search routes by name or route code..."
            className="h-10 pl-10 text-xs rounded-xl border-border/70 focus-visible:ring-1 focus-visible:border-emerald-500"
          />
        </div>

        <div className="flex items-center gap-2">
          {/* View Mode Toggle */}
          <div className="flex items-center p-1 border border-border/80 rounded-xl bg-muted/30">
            <button
              type="button"
              onClick={() => setViewMode('grid')}
              className={cn(
                'p-1.5 rounded-lg text-xs font-semibold transition-all flex items-center gap-1.5 px-2.5',
                viewMode === 'grid'
                  ? 'bg-card text-foreground shadow-xs border border-border/60'
                  : 'text-muted-foreground hover:text-foreground'
              )}
            >
              <LayoutGrid className="size-3.5" />
              Cards
            </button>
            <button
              type="button"
              onClick={() => setViewMode('table')}
              className={cn(
                'p-1.5 rounded-lg text-xs font-semibold transition-all flex items-center gap-1.5 px-2.5',
                viewMode === 'table'
                  ? 'bg-card text-foreground shadow-xs border border-border/60'
                  : 'text-muted-foreground hover:text-foreground'
              )}
            >
              <List className="size-3.5" />
              Table
            </button>
          </div>

          <Button
            variant="outline"
            size="sm"
            className="h-10 gap-1.5 font-semibold text-xs rounded-xl border-border/80"
            onClick={() => toast.success('All route schedules are up to date')}
          >
            <RefreshCw className="size-3.5" />
            Sync Schedules
          </Button>

          {canEdit && (
            <CopyRoutesDialog years={copyYears} currentYearName={currentYearName} />
          )}

          {canEdit && (
            <Button
              onClick={handleOpenAdd}
              size="sm"
              className="h-10 px-4 font-semibold text-xs bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl shadow-sm gap-2"
            >
              <Plus className="size-4" />
              Add New Route
            </Button>
          )}
        </div>
      </div>

      {/* GRID CARDS VIEW */}
      {viewMode === 'grid' && (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {filteredRoutes.length === 0 ? (
            <div className="col-span-full py-12 text-center border border-dashed border-border rounded-none bg-card">
              <RouteIcon className="size-10 text-muted-foreground/40 mx-auto mb-2" />
              <h4 className="text-sm font-semibold text-foreground">No routes found</h4>
              <p className="text-xs text-muted-foreground mt-1">
                {routes.length === 0 && copyYears.length > 0
                  ? `${currentYearName} has no routes yet. Build one, or start from a year that already has them.`
                  : 'Try searching for another term or click "Add New Route" to create one.'}
              </p>
              {/* The empty state is where a school landing in a fresh year
                  actually is, so the way out of it is offered here and not only
                  in the toolbar. Hidden while a SEARCH is what emptied the grid
                  — copying a whole yard is not the answer to a typo. */}
              {canEdit && routes.length === 0 && (
                <CopyRoutesDialog
                  years={copyYears}
                  currentYearName={currentYearName}
                  variant="quiet"
                />
              )}
            </div>
          ) : (
            filteredRoutes.map((route) => (
              <div
                key={route.route_id}
                className="group relative border border-border/80 bg-card rounded-none p-5 hover:border-emerald-500/50 hover:shadow-md transition-all space-y-4 flex flex-col justify-between"
              >
                <div className="space-y-3">
                  {/* Top Badges */}
                  <div className="flex items-center justify-between gap-2">
                    <Badge variant="outline" className="font-mono text-xs font-bold px-2.5 py-0.5 rounded-lg bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-400 border-emerald-200 dark:border-emerald-800">
                      {route.code || 'Route'}
                    </Badge>
                    <div className="flex items-center gap-1.5">
                      <span className={cn(
                        "inline-block size-2 rounded-full",
                        route.is_active ? "bg-emerald-500" : "bg-muted-foreground/40"
                      )} />
                      <span className="text-[11px] font-semibold capitalize text-muted-foreground">
                        {route.direction === 'both' ? 'Both ways' : `${route.direction} only`}
                      </span>
                      {canEdit && (
                        <RouteActionsMenu
                          routeName={route.route_name}
                          onEdit={() => handleOpenEdit(route)}
                          onDelete={() => handleOpenDelete(route)}
                        />
                      )}
                    </div>
                  </div>

                  {/* Route Title */}
                  <div>
                    <h3 className="text-base font-bold text-foreground group-hover:text-emerald-600 transition-colors">
                      {route.route_name}
                    </h3>
                  </div>
                </div>

                {/* Bottom Stats & Quick Action */}
                <div className="pt-4 border-t border-border/60 space-y-3">
                  <div className="grid grid-cols-2 gap-2 text-xs">
                    <div className="flex items-center gap-2 p-2 rounded-xl bg-muted/30 border border-border/40">
                      <MapPin className="size-4 text-emerald-600 shrink-0" />
                      <div>
                        <div className="text-[10px] text-muted-foreground font-medium">Stops</div>
                        <div className="font-bold text-foreground">{route.stops} Stops</div>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 p-2 rounded-xl bg-muted/30 border border-border/40">
                      <Users className="size-4 text-orange-600 shrink-0" />
                      <div>
                        <div className="text-[10px] text-muted-foreground font-medium">Riders</div>
                        <div className="font-bold text-foreground">
                          {route.riders}
                          {route.capacity ? (
                            <span className="font-medium text-muted-foreground"> / {route.capacity} seats</span>
                          ) : null}
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Bus & crew — assignable right here when both trips share it */}
                  <CrewStrip
                    state={crewFor(route)}
                    names={crewNames}
                    canEdit={canEdit}
                    onAssign={() => handleOpenCrew(route)}
                  />

                  {/* Action Link */}
                  <Link href={`/transport/routes/${route.route_id}`} className="block">
                    <Button
                      variant="outline"
                      size="sm"
                      className="w-full h-9 text-xs font-semibold rounded-xl border-border hover:border-emerald-500 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 hover:text-emerald-700 justify-between px-3.5 group-hover:shadow-xs"
                    >
                      <span>Edit Route & Stops</span>
                      <ArrowRight className="size-3.5" />
                    </Button>
                  </Link>
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {/* TABLE VIEW */}
      {viewMode === 'table' && (
        <div className="border border-border/80 rounded-none bg-card shadow-xs overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-border/85 bg-muted/40 font-semibold text-muted-foreground uppercase tracking-wider text-[11px]">
                  <th className="px-5 py-3.5 w-32">Route No.</th>
                  <th className="px-5 py-3.5">Route Name</th>
                  <th className="px-5 py-3.5 text-center w-32">Stops</th>
                  <th className="px-5 py-3.5 text-center w-36">Direction</th>
                  <th className="px-5 py-3.5">Bus &amp; driver</th>
                  <th className="px-5 py-3.5 text-center w-56">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60">
                {filteredRoutes.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="text-center py-10 text-muted-foreground">
                      No routes found. Create a route to get started.
                    </td>
                  </tr>
                ) : (
                  filteredRoutes.map((route) => (
                    <tr key={route.route_id} className="hover:bg-muted/10 transition-colors">
                      <td className="px-5 py-3.5 font-mono font-bold text-foreground">
                        {route.code || '—'}
                      </td>
                      <td className="px-5 py-3.5 font-semibold text-foreground">
                        <Link
                          href={`/transport/routes/${route.route_id}`}
                          className="hover:text-emerald-600 hover:underline transition-colors block"
                        >
                          {route.route_name}
                        </Link>
                      </td>
                      <td className="px-5 py-3.5 text-center">
                        <Badge variant="outline" className="font-semibold px-2.5 py-0.5 rounded-full">
                          {route.stops} Stops
                        </Badge>
                      </td>
                      <td className="px-5 py-3.5 text-center text-muted-foreground capitalize">
                        {route.direction === 'both' ? 'Both ways' : route.direction}
                      </td>
                      <td className="px-5 py-3.5">
                        <CrewText state={crewFor(route)} names={crewNames} />
                      </td>
                      <td className="px-5 py-3.5 text-center space-x-1.5 whitespace-nowrap">
                        {canEdit && (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => handleOpenCrew(route)}
                            className="h-8 text-xs font-semibold px-3 gap-1.5 rounded-lg hover:bg-blue-50 hover:text-blue-700 hover:border-blue-300"
                          >
                            <Bus className="size-3.5" />
                            Crew
                          </Button>
                        )}
                        <Link href={`/transport/routes/${route.route_id}`}>
                          <Button
                            variant="outline"
                            size="sm"
                            className="h-8 text-xs font-semibold px-3 gap-1.5 rounded-lg hover:bg-emerald-50 hover:text-emerald-700 hover:border-emerald-300"
                          >
                            <Edit2 className="size-3.5" />
                            Edit
                          </Button>
                        </Link>
                        {canEdit && (
                          <RouteActionsMenu
                            routeName={route.route_name}
                            onEdit={() => handleOpenEdit(route)}
                            onDelete={() => handleOpenDelete(route)}
                          />
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Add Route Dialog */}
      <Dialog open={addDialogOpen} onOpenChange={setAddDialogOpen}>
        <DialogContent className="text-xs sm:max-w-xl">
          <DialogHeader icon={RouteIcon}>
            <DialogTitle>Add New Route</DialogTitle>
            <DialogDescription>
              Define route details and set up initial stop locations.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleAddSubmit} id="add-route-form" className="space-y-6">
            {/* Header Fields */}
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-1.5 col-span-2 sm:col-span-1">
                  <Label className="text-xs font-semibold text-foreground">
                    Route Name <span className="text-destructive">*</span>
                  </Label>
                  <Input
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="e.g. Route-001 or North Campus"
                    required
                    className="h-10 text-xs rounded-xl border-border/80 focus-visible:ring-1"
                  />
                </div>

                <div className="space-y-1.5 col-span-2 sm:col-span-1">
                  <Label className="text-xs font-semibold text-foreground">Route No / Code</Label>
                  <Input
                    value={code}
                    onChange={(e) => setCode(e.target.value)}
                    placeholder="e.g. R222"
                    className="h-10 text-xs font-mono rounded-xl border-border/80 focus-visible:ring-1"
                  />
                </div>

                <div className="space-y-1.5 col-span-2 sm:col-span-1">
                  <Label className="text-xs font-semibold text-foreground">Direction Runs</Label>
                  <Select
                    value={direction}
                    onValueChange={(val) => setDirection(val as 'pickup' | 'drop' | 'both')}
                  >
                    <SelectTrigger className="h-10 text-xs rounded-xl border-border/80">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="both" className="text-xs">Both ways</SelectItem>
                      <SelectItem value="pickup" className="text-xs">Pick-up only</SelectItem>
                      <SelectItem value="drop" className="text-xs">Drop only</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <div className="flex items-center justify-between col-span-2 sm:col-span-1 border border-border/60 rounded-xl px-3.5 py-2 bg-muted/20">
                  <span className="text-xs font-semibold text-foreground">Running Status</span>
                  <Switch checked={isActive} onCheckedChange={setIsActive} />
                </div>
              </div>
            </div>

            <DialogSection
              title="Route Stops Sequence"
              description={`In the order the bus calls at them. At least ${MIN_STOPS_PER_ROUTE}, and no two with the same name.`}
              aside={
                <Badge variant="outline" className="text-[11px] font-semibold border-emerald-200 bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-400 px-2.5 py-0.5">
                  {stops.length} {stops.length === 1 ? 'Stop' : 'Stops'}
                </Badge>
              }
            >
              {/* Dynamic Stop Name Inputs */}
              <div className="space-y-2.5">
                {stops.map((stop, index) => {
                  const pinned = stop.latitude != null && stop.longitude != null;
                  const mapOpen = mapRow === index;

                  return (
                  <div
                    key={index}
                    className="group relative rounded-none border border-border/80 bg-card hover:border-emerald-500/40 transition-colors shadow-xs"
                  >
                    <div className="flex items-center gap-3 p-2.5">
                    {/* Sequential Badge */}
                    <div className="flex items-center justify-center size-7 rounded-full bg-emerald-600 text-white font-bold text-xs shrink-0 shadow-xs">
                      {index + 1}
                    </div>

                    {/* Stop Name Field Only */}
                    <div className="flex-1">
                      <Input
                        value={stop.name}
                        onChange={(e) => handleStopChange(index, e.target.value)}
                        placeholder={`Stop ${index + 1} – Stop Name`}
                        aria-invalid={duplicateRows.has(index) || undefined}
                        className={cn(
                          'h-9 text-xs rounded-lg border-border/60 focus-visible:ring-1 focus-visible:border-emerald-500',
                          duplicateRows.has(index) &&
                            'border-destructive bg-destructive-subtle focus-visible:border-destructive',
                        )}
                      />
                    </div>

                    {/* Place it on the map — optional, and only ever a help:
                        a stop with no pin is a stop that has not been mapped
                        yet, not an invalid one. */}
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => setMapRow(mapOpen ? null : index)}
                      aria-expanded={mapOpen}
                      className={cn(
                        "h-8 px-2 rounded-lg shrink-0 gap-1.5 text-xs font-semibold",
                        pinned
                          ? "text-emerald-600 hover:text-emerald-700 hover:bg-emerald-50 dark:hover:bg-emerald-950/40"
                          : "text-muted-foreground hover:text-foreground"
                      )}
                      title={pinned ? 'On the map' : 'Find this stop on the map'}
                    >
                      <MapPin className="size-4" />
                      {pinned ? 'Pinned' : 'Map'}
                    </Button>

                    {/* Remove Action */}
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => handleRemoveStop(index)}
                      className="h-8 w-8 p-0 text-muted-foreground hover:text-destructive hover:bg-destructive/10 rounded-lg shrink-0"
                      title="Remove stop"
                    >
                      <Trash2 className="size-4" />
                    </Button>
                    </div>

                    {pinned && !mapOpen && (
                      <p className="px-2.5 pb-2.5 -mt-1 text-[11px] font-mono text-muted-foreground">
                        {stop.latitude}, {stop.longitude}
                      </p>
                    )}

                    {mapOpen && (
                      <div className="px-2.5 pb-2.5">
                        <StopMapPicker
                          value={
                            pinned
                              ? { latitude: stop.latitude!, longitude: stop.longitude! }
                              : null
                          }
                          onPick={(point) => {
                            handleStopPin(index, point);
                            setMapRow(null);
                            toast.success(
                              `Stop ${index + 1} pinned at ${point.latitude}, ${point.longitude}`
                            );
                          }}
                          onClear={() => handleStopPin(index, null)}
                          onClose={() => setMapRow(null)}
                        />
                      </div>
                    )}
                  </div>
                  );
                })}
              </div>

              {stopProblem && (
                <p
                  role="alert"
                  className="flex items-start gap-2 rounded-lg border border-destructive/25 bg-destructive-subtle px-3 py-2 text-[11px] text-foreground"
                >
                  <AlertCircle className="mt-px size-3.5 shrink-0 text-destructive" aria-hidden />
                  {stopProblem}
                </p>
              )}

              {/* Add Stop Button */}
              <Button
                type="button"
                variant="outline"
                onClick={handleAddStop}
                className="w-full h-10 border-dashed border-emerald-500/40 text-emerald-600 hover:text-emerald-700 hover:bg-emerald-50 dark:hover:bg-emerald-950/30 hover:border-emerald-500 font-semibold text-xs rounded-xl gap-2 mt-2"
              >
                <Plus className="size-4" />
                Add Stop
              </Button>
            </DialogSection>
          </form>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setAddDialogOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" form="add-route-form" disabled={isPending}>
              {isPending ? <Loader2 className="size-4 animate-spin" /> : 'Create Route'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Edit Route Details Dialog — the stops live on the route's own page */}
      <Dialog open={editDialogOpen} onOpenChange={setEditDialogOpen}>
        <DialogContent className="text-xs sm:max-w-md">
          <DialogHeader icon={Edit2}>
            <DialogTitle>Edit Route Details</DialogTitle>
            <DialogDescription>
              Name, number, direction and whether it is running. Stops are changed on the
              route&apos;s own page, and the bus and crew under Crew.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleEditSubmit} id="edit-route-form" className="grid grid-cols-2 gap-4">
            <div className="space-y-1.5 col-span-2">
              <Label htmlFor="edit-route-name" className="text-xs font-semibold text-foreground">
                Route Name <span className="text-destructive">*</span>
              </Label>
              <Input
                id="edit-route-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Route-001 or North Campus"
                required
                className="h-10 text-xs rounded-xl border-border/80 focus-visible:ring-1"
              />
            </div>

            <div className="space-y-1.5 col-span-2 sm:col-span-1">
              <Label htmlFor="edit-route-code" className="text-xs font-semibold text-foreground">
                Route No / Code
              </Label>
              <Input
                id="edit-route-code"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                placeholder="e.g. R222"
                className="h-10 text-xs font-mono rounded-xl border-border/80 focus-visible:ring-1"
              />
            </div>

            <div className="space-y-1.5 col-span-2 sm:col-span-1">
              <Label className="text-xs font-semibold text-foreground">Direction Runs</Label>
              <Select
                value={direction}
                onValueChange={(val) => setDirection(val as 'pickup' | 'drop' | 'both')}
              >
                <SelectTrigger className="h-10 text-xs rounded-xl border-border/80">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="both" className="text-xs">Both ways</SelectItem>
                  <SelectItem value="pickup" className="text-xs">Pick-up only</SelectItem>
                  <SelectItem value="drop" className="text-xs">Drop only</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="flex items-center justify-between col-span-2 border border-border/60 rounded-xl px-3.5 py-2 bg-muted/20">
              <span className="text-xs font-semibold text-foreground">Running Status</span>
              <Switch checked={isActive} onCheckedChange={setIsActive} aria-label="Route is running" />
            </div>
          </form>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setEditDialogOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" form="edit-route-form" disabled={isPending}>
              {isPending ? <Loader2 className="size-4 animate-spin" /> : 'Save Changes'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {crewRoute && (
        <RouteCrewDialog
          key={crewKey}
          open={crewOpen}
          onOpenChange={setCrewOpen}
          route={{
            id: crewRoute.route_id,
            name: crewRoute.route_name,
            riders: crewRoute.riders,
          }}
          state={crewFor(crewRoute)}
          vehicles={vehicleOptions}
          drivers={driverOptions}
          attendants={attendantOptions}
          names={crewNames}
        />
      )}

      {/* Delete Route Confirm Dialog */}
      <ConfirmDialog
        open={deleteDialogOpen}
        onOpenChange={setDeleteDialogOpen}
        title="Delete Route?"
        description={`Are you sure you want to delete the route "${selectedRoute?.route_name || ''}"? This action is permanent and cannot be undone.`}
        confirmLabel="Delete"
        destructive
        onConfirm={handleDeleteConfirm}
      />
    </div>
  );
}

/** A route's ⋮ menu: edit its details, or delete it. Shown only to editors. */
function RouteActionsMenu({
  routeName,
  onEdit,
  onDelete,
}: {
  routeName: string;
  onEdit: () => void;
  onDelete: () => void;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-8 w-8 p-0 rounded-lg"
          aria-label={`More actions for ${routeName}`}
        >
          <MoreVertical className="size-4 text-muted-foreground" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="text-xs">
        <DropdownMenuItem onSelect={onEdit}>
          <Edit2 className="size-3.5" /> Edit Details
        </DropdownMenuItem>
        <DropdownMenuItem variant="destructive" onSelect={onDelete}>
          <Trash2 className="size-3.5" /> Delete Route
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * The card's bus & crew line, and the button that changes it.
 *
 * Says which of three things is true — one crew for every trip, a different one
 * per trip, or nobody — because "Bus: KA01" on a route whose afternoon run is
 * a different bus is wrong for half the day.
 */
function CrewStrip({
  state,
  names,
  canEdit,
  onAssign,
}: {
  state: RouteCrewState;
  names: CrewNames;
  canEdit: boolean;
  onAssign: () => void;
}) {
  const reading = readCrew(state);
  const both = state.runs.length > 1;

  const caption =
    reading.kind === 'split'
      ? 'Bus & driver · differs by trip'
      : reading.kind === 'common' && reading.from === 'trips'
        ? both
          ? 'Bus & driver · both trips'
          : `Bus & driver · ${TRIP_LABEL[state.runs[0]].toLowerCase()} trip`
        : 'Bus & driver';

  return (
    <div
      className={cn(
        'flex items-center gap-2.5 p-2 rounded-xl border text-xs',
        reading.kind === 'split'
          ? 'border-amber-300/70 bg-amber-50/70 dark:bg-amber-950/30 dark:border-amber-800/60'
          : 'border-border/40 bg-muted/30',
      )}
    >
      <Bus className="size-4 text-blue-600 shrink-0" />
      <div className="min-w-0 flex-1">
        <div className="text-[10px] text-muted-foreground font-medium">{caption}</div>
        {reading.kind === 'split' ? (
          reading.byTrip.map((trip) => (
            <div key={trip.kind} className="text-[11px] font-semibold text-foreground truncate">
              <span className="font-medium text-muted-foreground">{TRIP_LABEL[trip.kind]}:</span>{' '}
              {describeCrew(trip.crew, names)}
            </div>
          ))
        ) : reading.kind === 'common' ? (
          <div className="font-bold text-foreground truncate">
            {describeCrew(reading.crew, names)}
          </div>
        ) : (
          <div className="font-semibold text-muted-foreground">Not assigned</div>
        )}
      </div>
      {canEdit && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={onAssign}
          className="h-7 px-2.5 text-[11px] font-semibold rounded-lg shrink-0 hover:border-blue-400 hover:bg-blue-50 hover:text-blue-700 dark:hover:bg-blue-950/40"
        >
          {reading.kind === 'none' ? 'Assign' : 'Change'}
        </Button>
      )}
    </div>
  );
}

/** The same reading as a table cell. */
function CrewText({ state, names }: { state: RouteCrewState; names: CrewNames }) {
  const reading = readCrew(state);
  if (reading.kind === 'none') {
    return <span className="text-muted-foreground">Not assigned</span>;
  }
  if (reading.kind === 'common') {
    return <span className="font-semibold text-foreground">{describeCrew(reading.crew, names)}</span>;
  }
  return (
    <span className="text-amber-700 dark:text-amber-400 font-semibold" title={reading.byTrip
      .map((trip) => `${TRIP_LABEL[trip.kind]}: ${describeCrew(trip.crew, names)}`)
      .join('\n')}>
      Differs by trip
    </span>
  );
}
