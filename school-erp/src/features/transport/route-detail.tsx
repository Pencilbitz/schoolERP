'use client';

import { useState, useMemo } from 'react';
import { useRouter } from 'next/navigation';
import {
  Plus,
  Trash2,
  Edit2,
  GripVertical,
  Loader2,
  MapPin,
  Bus,
  User,
  Users,
  Route as RouteIcon,
  Clock,
  ExternalLink,
  Eye,
  Info,
  Check,
  AlertCircle,
} from '@/components/icon-set';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import dynamic from 'next/dynamic';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { notifyActionFailure } from '@/components/feedback/notice';
import { batchUpdateRouteStops, removeRoute } from '@/features/transport/actions';
import { googleMapsLegs, type PinnedStop } from '@/features/transport/google-maps-link';
import {
  MIN_STOPS_PER_ROUTE,
  readStopList,
  stopNameKey,
} from '@/features/transport/stop-rules';
import { toast } from 'sonner';
import { useTransition } from '@/hooks/use-transition';
import { formatDateTime } from '@/lib/format';
import { cn } from '@/lib/utils';
import Link from 'next/link';

/**
 * Leaflet and its stylesheet are a couple of hundred kilobytes, and a route is
 * usually opened to read it — so the picker arrives only when a row asks.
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

const RouteInteractiveMap = dynamic(
  () => import('@/components/shared/route-interactive-map').then((mod) => mod.RouteInteractiveMap),
  {
    ssr: false,
    loading: () => (
      <div className="w-full h-[480px] rounded-2xl bg-slate-100 dark:bg-slate-950 flex flex-col items-center justify-center gap-2 border border-border">
        <Loader2 className="size-8 text-emerald-500 animate-spin" />
        <span className="text-xs text-muted-foreground font-semibold">Loading Interactive Map...</span>
      </div>
    ),
  }
);

export interface RouteStop {
  id: string;
  name: string;
  landmark: string | null;
  sequenceNo: number;
  pickupTime: string | null;
  dropTime: string | null;
  feeTypeId: string | null;
  feeTypeName: string | null;
  isActive: boolean;
  /** Where the bus actually pulls in. Null on both means it is not on the map. */
  latitude: number | null;
  longitude: number | null;
  riders: RouteRider[];
}

export interface RouteRider {
  id: string;
  studentId: string;
  name: string;
  rollNo: number | null;
  className: string | null;
  direction: string;
  startsOn: string;
}

interface RouteDetailProps {
  route: {
    id: string;
    name: string;
    code: string | null;
    direction: 'pickup' | 'drop' | 'both';
    is_active: boolean;
    vehicle_id: string | null;
    driver_id: string | null;
    /** Null when nobody has measured the run — not zero kilometres. */
    total_distance_km: number | null;
    updated_at: string;
  };
  routeLoad?: {
    registration_no?: string | null;
    driver_name?: string | null;
    riders?: number | null;
    stops?: number | null;
  } | null;
  stops: RouteStop[];
  feeTypes: { label: string; value: string }[];
  students: { label: string; value: string }[];
  canEdit: boolean;
}

interface EditableStopItem {
  id?: string;
  name: string;
  /** Where the bus pulls in. Null on both means this stop is not on the map. */
  latitude?: number | null;
  longitude?: number | null;
}

/** The saved stop as the editor holds it — name, order, and its pin. */
function toEditable(stop: RouteStop): EditableStopItem {
  return {
    id: stop.id,
    name: stop.name,
    latitude: stop.latitude,
    longitude: stop.longitude,
  };
}

/** One figure about the route. The text wraps inside the card, never past it. */
function StatCard({
  icon: Icon,
  tone,
  label,
  value,
}: {
  icon: typeof MapPin;
  tone: string;
  label: string;
  value: string | number;
}) {
  return (
    <div className="flex min-w-0 items-center gap-3 rounded-xl border border-border/80 bg-card p-3 shadow-xs @min-[40rem]:p-4">
      <div className={cn('flex size-11 shrink-0 items-center justify-center rounded-xl', tone)}>
        <Icon className="size-5" />
      </div>
      <div className="min-w-0">
        <div className="text-[11px] leading-tight font-semibold text-muted-foreground">{label}</div>
        <div className="mt-0.5 text-sm leading-tight font-extrabold break-words text-foreground">
          {value}
        </div>
      </div>
    </div>
  );
}

export function RouteDetail({
  route,
  routeLoad,
  stops,
  feeTypes,
  students,
  canEdit,
}: RouteDetailProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  const [hoveredStopId, setHoveredStopId] = useState<string | null>(null);
  const [isEditMode, setIsEditMode] = useState(false); // Default read-only mode until Edit Route is clicked
  const [deleteRouteOpen, setDeleteRouteOpen] = useState(false);

  // Form states
  const [routeName, setRouteName] = useState(route.name);
  const [routeCode, setRouteCode] = useState(route.code || '');
  /** Which stop row has the map panel open. Only one at a time. */
  const [mapRow, setMapRow] = useState<number | null>(null);

  const [editableStops, setEditableStops] = useState<EditableStopItem[]>(() => {
    const initial = stops.map(toEditable);
    // One blank row, not two invented place names: a sample stop typed into
    // the form is a sample stop saved to the route.
    return initial.length > 0 ? initial : [{ name: '' }];
  });

  // Drag & drop state
  const [draggedIndex, setDraggedIndex] = useState<number | null>(null);

  const handleStartEdit = () => {
    setRouteName(route.name);
    setRouteCode(route.code || '');
    const initialStops = stops.map(toEditable);
    setEditableStops(initialStops.length > 0 ? initialStops : [{ name: '' }]);
    setMapRow(null);
    setIsEditMode(true);
  };

  const handleCancelEdit = () => {
    setRouteName(route.name);
    setRouteCode(route.code || '');
    const initialStops = stops.map(toEditable);
    setEditableStops(initialStops);
    setMapRow(null);
    setIsEditMode(false);
  };

  const handleAddStop = () => {
    setEditableStops((prev) => [...prev, { name: '' }]);
  };

  /** The pin from the map, and the place's own name if the row is still blank. */
  const handleStopPin = (
    index: number,
    point: { latitude: number; longitude: number; label?: string } | null,
  ) => {
    setEditableStops((prev) => {
      const updated = [...prev];
      const row = updated[index];
      updated[index] = point
        ? {
            ...row,
            name: row.name.trim() || point.label || row.name,
            latitude: point.latitude,
            longitude: point.longitude,
          }
        : { ...row, latitude: null, longitude: null };
      return updated;
    });
  };

  const handleRemoveStop = (index: number) => {
    setMapRow(null);
    setEditableStops((prev) => {
      if (prev.length <= 1) return [{ name: '' }];
      return prev.filter((_, i) => i !== index);
    });
  };

  const handleStopNameChange = (index: number, name: string) => {
    setEditableStops((prev) => {
      const updated = [...prev];
      updated[index] = { ...updated[index], name };
      return updated;
    });
  };

  // Drag and drop reordering handlers
  const handleDragStart = (e: React.DragEvent, index: number) => {
    setDraggedIndex(index);
    e.dataTransfer.effectAllowed = 'move';
  };

  const handleDragOver = (e: React.DragEvent, index: number) => {
    e.preventDefault();
    if (draggedIndex === null || draggedIndex === index) return;

    const updated = [...editableStops];
    const movedItem = updated[draggedIndex];
    updated.splice(draggedIndex, 1);
    updated.splice(index, 0, movedItem);
    setDraggedIndex(index);
    setEditableStops(updated);
  };

  const handleDragEnd = () => {
    setDraggedIndex(null);
  };

  /*
   * The stop list judged as it is edited, by the very function the server uses.
   * A duplicate or a route dropped to two stops is caught while the offending
   * row is still on screen, rather than after a save that throws the edit away.
   */
  const stopProblem = useMemo(() => {
    const verdict = readStopList(editableStops);
    return 'error' in verdict ? verdict.error : null;
  }, [editableStops]);

  /** Rows repeating a name above them, so the guilty field can say so. */
  const duplicateRows = useMemo(() => {
    const seen = new Set<string>();
    const flagged = new Set<number>();
    editableStops.forEach((stop, index) => {
      const key = stopNameKey(stop.name);
      if (!key) return;
      if (seen.has(key)) flagged.add(index);
      else seen.add(key);
    });
    return flagged;
  }, [editableStops]);

  const handleSaveRoute = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!routeName.trim()) {
      toast.error('Route name is required');
      return;
    }
    // The server says the same thing; saying it here keeps the edit on screen
    // with the offending row still marked.
    if (stopProblem) {
      toast.error(stopProblem);
      return;
    }

    startTransition(async () => {
      const stopsPayload = editableStops
        .map((s, idx) => ({
          id: s.id,
          name: s.name,
          sequence_no: idx + 1,
          // Sent every time, including as null: the editor loads the saved pin,
          // so an omitted field would be the only way to lose one.
          latitude: s.latitude ?? null,
          longitude: s.longitude ?? null,
        }))
        .filter((s) => s.name.trim().length > 0);

      const res = await batchUpdateRouteStops(
        route.id,
        {
          name: routeName,
          code: routeCode || null,
        },
        stopsPayload
      );

      if (res.ok) {
        toast.success('Route and stops updated.');
        setIsEditMode(false);
        router.refresh();
      } else {
        notifyActionFailure(res, { title: 'Could not update route.' });
      }
    });
  };

  const handleDeleteRoute = async () => {
    startTransition(async () => {
      const res = await removeRoute(route.id);
      if (res.ok) {
        toast.success('Route deleted.');
        router.push('/transport');
      } else {
        notifyActionFailure(res, { title: 'Could not delete route.' });
      }
    });
  };

  const totalRidersCount = stops.reduce((acc, s) => acc + s.riders.length, 0);

  /**
   * How long the run takes, read off the first and last pick-up rather than
   * guessed. Nothing in the database holds a duration, and the two stop times
   * are the only honest source for one — so until a route has two of them the
   * tile says so instead of showing a number somebody might plan around.
   */
  const pickupMinutes = stops
    .map((s) => s.pickupTime)
    .filter((t): t is string => Boolean(t))
    .map((t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5)))
    .sort((a, b) => a - b);
  const runMinutes =
    pickupMinutes.length < 2
      ? 'Not known'
      : `${pickupMinutes[pickupMinutes.length - 1] - pickupMinutes[0]} mins`;
  const activeStopsList: EditableStopItem[] = isEditMode
    ? editableStops
    : stops.map(toEditable);

  /**
   * The pin a stop was given while the route was being added.
   *
   * Held separately because the edit-mode list is only names and ids — the
   * coordinates belong to the saved stop, not to the row being dragged.
   */
  const stopPoint = new Map(
    stops.map((s) => [s.id, { latitude: s.latitude, longitude: s.longitude }]),
  );
  const pointOf = (stop: EditableStopItem) =>
    stop.latitude != null && stop.longitude != null
      ? { latitude: stop.latitude, longitude: stop.longitude }
      : stop.id
        ? (() => {
            const saved = stopPoint.get(stop.id);
            return saved?.latitude != null && saved.longitude != null
              ? { latitude: saved.latitude, longitude: saved.longitude }
              : null;
          })()
        : null;

  const pinnedStops: PinnedStop[] = [];
  const unpinnedNames: string[] = [];
  activeStopsList.forEach((stop, index) => {
    const pin = pointOf(stop);
    if (pin) pinnedStops.push({ sequenceNo: index + 1, ...pin });
    else unpinnedNames.push(stop.name.trim() || `Stop ${index + 1}`);
  });
  const mapsLegs = googleMapsLegs(pinnedStops);

  return (
    <div className="space-y-6 pb-24">
      {/* 1. Header Card */}
      <div className="p-4 sm:p-6 border border-border/80 bg-card rounded-xl shadow-xs space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-center gap-4">
            {/* Bus Icon Box */}
            <div className="size-16 rounded-2xl bg-emerald-100 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 flex items-center justify-center text-emerald-600 shrink-0">
              <Bus className="size-8" />
            </div>

            {/* Route Info */}
            <div className="min-w-0 space-y-2">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                {isEditMode ? (
                  <Input
                    value={routeName}
                    onChange={(e) => setRouteName(e.target.value)}
                    className="h-9 font-extrabold text-lg text-foreground rounded-lg border-border/80 w-64"
                    placeholder="Route Name"
                  />
                ) : (
                  <h1 className="text-xl font-extrabold text-foreground tracking-tight">
                    {route.name}
                  </h1>
                )}
                <Badge
                  variant="outline"
                  className={cn(
                    "font-semibold px-2.5 py-0.5 rounded-full text-xs",
                    route.is_active
                      ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-400 border-emerald-200"
                      : "bg-muted text-muted-foreground border-border"
                  )}
                >
                  {route.is_active ? 'Active' : 'Not running'}
                </Badge>
              </div>

              {/* Sub Details Grid */}
              <div className="flex items-start gap-x-6 gap-y-2 text-xs text-muted-foreground flex-wrap">
                <div>
                  <span className="text-[11px] block font-semibold text-muted-foreground/80">Route No.</span>
                  {isEditMode ? (
                    <Input
                      value={routeCode}
                      onChange={(e) => setRouteCode(e.target.value)}
                      className="h-7 text-xs font-mono font-bold text-emerald-600 w-20 rounded-md mt-0.5"
                      placeholder="03"
                    />
                  ) : (
                    <span className="font-mono font-extrabold text-sm text-emerald-600">
                      {route.code || '—'}
                    </span>
                  )}
                </div>

                <div className="border-border/60 sm:border-l sm:pl-6">
                  <span className="text-[11px] block font-semibold text-muted-foreground/80">Direction</span>
                  <span className="font-semibold text-foreground capitalize">
                    {route.direction === 'both' ? 'Both Ways' : route.direction}
                  </span>
                </div>

                <div className="border-border/60 sm:border-l sm:pl-6">
                  <span className="text-[11px] block font-semibold text-muted-foreground/80">Last Updated</span>
                  <span className="font-medium text-foreground">
                    {formatDateTime(route.updated_at)}
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* Action Buttons Header */}
          <div className="flex flex-wrap items-center gap-2.5">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setIsEditMode(!isEditMode)}
              className={cn(
                "h-9 text-xs font-semibold px-3.5 rounded-xl border-border gap-1.5",
                !isEditMode && "bg-muted/40"
              )}
            >
              <Eye className="size-4 text-muted-foreground" /> {isEditMode ? 'View Route' : 'Preview'}
            </Button>

            {/* The times and the crew live on the trip, not the route: the
                morning run and the run home are routinely a different bus. */}
            <Button
              asChild
              variant="outline"
              size="sm"
              className="h-9 text-xs font-semibold px-3.5 rounded-xl border-border gap-1.5"
            >
              <Link href={`/transport/routes/${route.id}/trips`}>
                <Clock className="size-4 text-muted-foreground" /> Trips &amp; Timings
              </Link>
            </Button>

            {canEdit && (
              <>
                <Button
                  onClick={handleStartEdit}
                  size="sm"
                  className="h-9 text-xs font-semibold px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white gap-1.5 shadow-xs"
                >
                  <Edit2 className="size-4" /> Edit Route
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setDeleteRouteOpen(true)}
                  className="h-9 text-xs font-semibold px-3.5 rounded-xl text-destructive border-destructive/40 hover:bg-destructive/10 gap-1.5"
                >
                  <Trash2 className="size-4" /> Delete Route
                </Button>
              </>
            )}
          </div>
        </div>
      </div>

      {/* 2. Key Metrics. Columns follow the width of this panel, not the window:
          the sidebar takes a share of it, and six across needs room for words
          like "Not measured" beside an icon. */}
      <div className="@container">
        <div className="grid grid-cols-2 gap-3 @min-[40rem]:grid-cols-3 @min-[40rem]:gap-4 @min-[75rem]:grid-cols-6">
          <StatCard
            icon={MapPin}
            tone="bg-emerald-100 dark:bg-emerald-950/60 text-emerald-600"
            label="Total Stops"
            value={activeStopsList.length}
          />
          <StatCard
            icon={Bus}
            tone="bg-blue-100 dark:bg-blue-950/60 text-blue-600"
            label="Assigned Bus"
            value={routeLoad?.registration_no || 'Not assigned'}
          />
          <StatCard
            icon={User}
            tone="bg-purple-100 dark:bg-purple-950/60 text-purple-600"
            label="Assigned Driver"
            value={routeLoad?.driver_name || 'Not assigned'}
          />
          <StatCard
            icon={Users}
            tone="bg-orange-100 dark:bg-orange-950/60 text-orange-600"
            label="Students Assigned"
            value={totalRidersCount}
          />
          <StatCard
            icon={RouteIcon}
            tone="bg-cyan-100 dark:bg-cyan-950/60 text-cyan-600"
            label="Distance"
            value={
              route.total_distance_km === null ? 'Not measured' : `${route.total_distance_km} km`
            }
          />
          <StatCard
            icon={Clock}
            tone="bg-rose-100 dark:bg-rose-950/60 text-rose-600"
            label="Time on the road"
            value={runMinutes}
          />
        </div>
      </div>

      {/* 3. Main Content: Left Column (Route Stops) & Right Column (Route Map) */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
        {/* LEFT COLUMN: Route Stops */}
        <div className="p-5 border border-border/80 bg-card rounded-xl shadow-xs space-y-4">
          {/* Section Header */}
          <div className="flex justify-between items-center border-b border-border/60 pb-3">
            <div className="flex items-center gap-2">
              <RouteIcon className="size-4 text-emerald-600" />
              <div>
                <h3 className="text-sm font-bold text-foreground">Route Stops</h3>
                <p className="text-[11px] text-muted-foreground">Manage and reorder stops for this route.</p>
              </div>
            </div>

            {/* Top + Add Stop button commented out to leave only the main + Add New Stop button below the list */}
            {/* {isEditMode && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleAddStop}
                className="h-8 text-xs font-semibold text-emerald-600 border-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 rounded-xl gap-1"
              >
                <Plus className="size-3.5" /> Add Stop
              </Button>
            )} */}
          </div>

          {/* Stops List */}
          <div className="space-y-3">
            {activeStopsList.map((stopItem, index) => {
              const pin = pointOf(stopItem);
              const mapOpen = mapRow === index;

              return (
              <div
                key={index}
                draggable={isEditMode && !mapOpen}
                onDragStart={(e) => isEditMode && handleDragStart(e, index)}
                onDragOver={(e) => isEditMode && handleDragOver(e, index)}
                onDragEnd={handleDragEnd}
                className={cn(
                  "group relative rounded-xl border border-border/70 bg-card transition-all shadow-2xs",
                  isEditMode && draggedIndex === index ? "opacity-50 border-emerald-500 bg-emerald-50/10" : "hover:border-border"
                )}
              >
                <div className="flex items-center gap-3 p-3">
                {/* Drag Handle - ONLY IN EDIT MODE */}
                {isEditMode && (
                  <div
                    className="cursor-grab active:cursor-grabbing text-muted-foreground/60 hover:text-foreground shrink-0 p-0.5"
                    title="Drag to reorder"
                  >
                    <GripVertical className="size-4" />
                  </div>
                )}

                {/* Number Circle Badge */}
                <div className="flex items-center justify-center size-7 rounded-full border-2 border-emerald-500 text-emerald-600 dark:text-emerald-400 font-bold text-xs shrink-0">
                  {index + 1}
                </div>

                {/* Stop Name Input (Edit Mode) or Text (Read-Only Mode) */}
                <div className="flex-1">
                  {isEditMode ? (
                    <Input
                      value={stopItem.name}
                      onChange={(e) => handleStopNameChange(index, e.target.value)}
                      placeholder={`Stop ${index + 1} – Stop Name`}
                      aria-invalid={duplicateRows.has(index) || undefined}
                      className={cn(
                        'h-9 text-xs rounded-lg border-border/60 focus-visible:ring-1 focus-visible:border-emerald-500 font-medium',
                        duplicateRows.has(index) &&
                          'border-destructive bg-destructive-subtle focus-visible:border-destructive',
                      )}
                    />
                  ) : (
                    <span className="text-xs font-bold text-foreground">
                      {stopItem.name}
                    </span>
                  )}
                </div>

                {/* Put this stop on the map — search a place or drop the pin.
                    Optional: a stop with no pin is one nobody has mapped yet. */}
                {isEditMode && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => setMapRow(mapOpen ? null : index)}
                    aria-expanded={mapOpen}
                    className={cn(
                      "h-8 px-2 rounded-lg shrink-0 gap-1.5 text-xs font-semibold",
                      pin
                        ? "text-emerald-600 hover:text-emerald-700 hover:bg-emerald-50 dark:hover:bg-emerald-950/40"
                        : "text-muted-foreground hover:text-foreground"
                    )}
                    title={pin ? 'On the map' : 'Find this stop on the map'}
                  >
                    <MapPin className="size-4" />
                    {pin ? 'Pinned' : 'Map'}
                  </Button>
                )}

                {/* Trash Delete Action Button - ONLY IN EDIT MODE */}
                {isEditMode && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => handleRemoveStop(index)}
                    className="h-8 w-8 p-0 text-destructive border-destructive/30 hover:bg-destructive/10 rounded-lg shrink-0"
                    title="Delete stop"
                  >
                    <Trash2 className="size-3.5" />
                  </Button>
                )}
                </div>

                {pin && !mapOpen && (
                  <p className="px-3 pb-2.5 -mt-1 text-[11px] font-mono text-muted-foreground">
                    {pin.latitude}, {pin.longitude}
                  </p>
                )}

                {mapOpen && (
                  <div className="px-3 pb-3">
                    <StopMapPicker
                      value={pin}
                      onPick={(point) => {
                        handleStopPin(index, point);
                        setMapRow(null);
                        toast.success(
                          `Stop ${index + 1} pinned at ${point.latitude}, ${point.longitude} — save the route to keep it.`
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

          {/* Add New Stop Container Card & Info Banner - ONLY IN EDIT MODE */}
          {isEditMode && (
            <>
              <button
                type="button"
                onClick={handleAddStop}
                className="w-full py-3.5 border-2 border-dashed border-emerald-500/40 hover:border-emerald-500 bg-emerald-50/20 dark:bg-emerald-950/20 hover:bg-emerald-50/40 rounded-xl text-emerald-600 font-semibold text-xs flex items-center justify-center gap-2 transition-all mt-2"
              >
                <div className="size-5 rounded-full border border-emerald-500 flex items-center justify-center">
                  <Plus className="size-3 text-emerald-600" />
                </div>
                Add New Stop
              </button>

              {stopProblem ? (
                <p
                  role="alert"
                  className="mt-3 flex items-start gap-2 rounded-xl border border-destructive/25 bg-destructive-subtle px-3 py-2.5 text-xs text-foreground"
                >
                  <AlertCircle className="mt-px size-4 shrink-0 text-destructive" aria-hidden />
                  {stopProblem}
                </p>
              ) : (
                <div className="flex items-center gap-2 p-3 rounded-xl bg-sky-50 dark:bg-sky-950/40 border border-sky-200 dark:border-sky-800/60 text-sky-700 dark:text-sky-300 text-xs font-medium mt-3">
                  <Info className="size-4 shrink-0 text-sky-600" />
                  <span>
                    Drag and drop the stops to change the order. A route needs at least{' '}
                    {MIN_STOPS_PER_ROUTE} stops, each with its own name.
                  </span>
                </div>
              )}
            </>
          )}
        </div>

        {/* RIGHT COLUMN: Route Map */}
        <div className="p-5 border border-border/80 bg-card rounded-xl shadow-xs space-y-4 lg:sticky lg:top-6">
          <div className="flex items-center justify-between gap-3 border-b border-border/60 pb-3">
            <div className="flex shrink-0 items-center gap-2">
              <MapPin className="size-4 text-emerald-600" />
              <h3 className="text-sm font-bold text-foreground">Route Map</h3>
            </div>
            <div className="flex flex-wrap items-center justify-end gap-x-3 gap-y-1">
              {mapsLegs.map((leg) => (
                <a
                  key={leg.from}
                  href={leg.href}
                  target="_blank"
                  rel="noreferrer"
                  className="text-xs font-semibold text-sky-600 hover:underline flex items-center gap-1.5"
                >
                  {mapsLegs.length === 1
                    ? 'Open in Google Maps'
                    : `Google Maps: stops ${leg.from} to ${leg.to}`}{' '}
                  <ExternalLink className="size-3.5" />
                </a>
              ))}
            </div>
          </div>

          {unpinnedNames.length > 0 && (
            <p className="flex items-start gap-2 rounded-lg border border-warning/40 bg-warning-subtle/40 px-3 py-2 text-xs text-foreground">
              <AlertCircle className="mt-px size-3.5 shrink-0 text-warning" aria-hidden />
              <span>
                <strong>{unpinnedNames.join(', ')}</strong>{' '}
                {unpinnedNames.length === 1 ? 'has' : 'have'} no saved location, so the place shown
                here is not real and Google Maps leaves {unpinnedNames.length === 1 ? 'it' : 'them'}{' '}
                out. Choose Edit Route to set {unpinnedNames.length === 1 ? 'it' : 'them'} on the
                map.
              </span>
            </p>
          )}

          <div className="rounded-xl overflow-hidden border border-border">
            <RouteInteractiveMap
              stops={activeStopsList.map((s, idx) => ({
                id: s.id || `stop-${idx}`,
                name: s.name,
                landmark: null,
                sequenceNo: idx + 1,
                pickupTime: null,
                dropTime: null,
                feeTypeId: null,
                feeTypeName: null,
                isActive: true,
                // A stop that was placed on the map is drawn where it actually
                // is, rather than at the sample position the map falls back to.
                latitude: s.id ? (stopPoint.get(s.id)?.latitude ?? null) : null,
                longitude: s.id ? (stopPoint.get(s.id)?.longitude ?? null) : null,
                riders: [],
              }))}
              routeName={routeName}
              activeStopId={hoveredStopId}
              onSelectStop={(id) => setHoveredStopId(id)}
            />
          </div>
        </div>
      </div>

      {/* 4. Bottom Action Bar - ONLY IN EDIT MODE */}
      {isEditMode && (
        <div className="fixed bottom-0 left-0 right-0 p-4 border-t border-border bg-card/95 backdrop-blur-md z-40 flex items-center justify-end gap-3 shadow-lg">
          <Button
            type="button"
            variant="outline"
            onClick={handleCancelEdit}
            className="h-10 text-xs px-5 rounded-xl font-medium"
          >
            Cancel
          </Button>
          <Button
            type="button"
            onClick={() => handleSaveRoute()}
            disabled={isPending}
            className="h-10 text-xs font-semibold px-6 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white shadow-sm gap-2"
          >
            {isPending ? <Loader2 className="size-4 animate-spin" /> : <Check className="size-4" />}
            Update Route
          </Button>
        </div>
      )}

      {/* Delete Route Confirm Dialog */}
      <ConfirmDialog
        open={deleteRouteOpen}
        onOpenChange={setDeleteRouteOpen}
        title="Delete Route?"
        description={`Are you sure you want to delete the route "${routeName}"? This will remove stop mappings.`}
        confirmLabel={isPending ? 'Deleting...' : 'Delete'}
        destructive
        onConfirm={handleDeleteRoute}
      />
    </div>
  );
}
