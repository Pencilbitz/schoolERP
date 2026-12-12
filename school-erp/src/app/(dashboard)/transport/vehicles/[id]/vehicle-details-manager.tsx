'use client';

import { useState, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  Save,
  Trash2,
  Edit2,
  Snowflake,
  MapPin,
  Bus,
  Camera,
  Loader2,
  X,
} from '@/components/icon-set';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Form } from '@/components/ui/form';
import { TextField } from '@/components/shared/form-fields';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { notifyActionFailure } from '@/components/feedback/notice';
import { updateVehicle, deleteVehicle } from '@/features/transport/actions';
import { vehicleSchema, type VehicleInput } from '@/features/transport/schema';
import { useTransition } from '@/hooks/use-transition';
import { formatDate } from '@/lib/format';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import { uploadVehicleImage } from '@/lib/supabase/storage';
import { setVehicleImage } from '@/features/transport/actions';

export interface VehicleDetails {
  id: string;
  registration_no: string;
  name: string | null;
  make_model: string | null;
  capacity: number | null;
  fitness_expiry: string | null;
  insurance_expiry: string | null;
  permit_expiry: string | null;
  pollution_expiry: string | null;
  is_active: boolean;
  notes: string | null;
  // Extras
  model: string | null;
  category: 'owned' | 'rented';
  is_ac: boolean;
  gps_enabled: boolean;
  gps_imei: string | null;
  speed_limit: number | null;
  image_url: string | null;
  school_id: string;
}

/**
 * The registration record of one bus — the Details tab of its 360 page. The
 * bus's identity (registration, badges) is drawn by the 360 header above, and
 * its papers have their own Documents tab, so this is the form alone.
 */
interface VehicleDetailsManagerProps {
  vehicle: VehicleDetails;
  /**
   * A signed link to the photo. The bucket is private (0289), so the path on
   * the row is not something an `<img>` can load — the page signs it.
   */
  photoUrl: string | null;
  canEdit: boolean;
}

export function VehicleDetailsManager({
  vehicle,
  photoUrl,
  canEdit,
}: VehicleDetailsManagerProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  // Image upload
  const imageInputRef = useRef<HTMLInputElement>(null);
  const [imageUploading, setImageUploading] = useState(false);
  const [previewUrl, setPreviewUrl] = useState<string | null>(photoUrl);

  // Mode states
  const [isEditMode, setIsEditMode] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);

  // Dialog states
  const [deleteVehicleOpen, setDeleteVehicleOpen] = useState(false);

  // Vehicle Details form hook
  const form = useForm<VehicleInput>({
    resolver: zodResolver(vehicleSchema),
    defaultValues: {
      registration_no: vehicle.registration_no,
      name: vehicle.name || '',
      make_model: vehicle.make_model || 'Bus',
      capacity: vehicle.capacity !== null ? vehicle.capacity : '',
      model: vehicle.model || '',
      category: vehicle.category || 'owned',
      is_ac: vehicle.is_ac,
      gps_enabled: vehicle.gps_enabled,
      gps_imei: vehicle.gps_imei || '',
      speed_limit: vehicle.speed_limit !== null ? vehicle.speed_limit : '',
      is_active: vehicle.is_active,
      notes: vehicle.notes || '',
      // Dates
      fitness_expiry: vehicle.fitness_expiry || '',
      insurance_expiry: vehicle.insurance_expiry || '',
      permit_expiry: vehicle.permit_expiry || '',
      pollution_expiry: vehicle.pollution_expiry || '',
    },
  });

  const handleUpdateSubmit = form.handleSubmit((values) => {
    startTransition(async () => {
      const res = await updateVehicle(vehicle.id, values);
      if (res.ok) {
        toast.success('Vehicle details updated.');
        setIsEditMode(false);
        router.refresh();
      } else {
        notifyActionFailure(res, { title: 'Could not update vehicle details.' });
      }
    });
  });

  const handleDeleteVehicle = async () => {
    startTransition(async () => {
      const res = await deleteVehicle(vehicle.id);
      if (res.ok) {
        toast.success('Vehicle record deleted.');
        router.push('/transport/vehicles');
      } else {
        notifyActionFailure(res, { title: 'Could not delete vehicle.' });
      }
    });
  };

  const handleImageUpload = async (file: File) => {
    if (file.size > 5 * 1024 * 1024) {
      toast.error('The photo must be under 5 MB.');
      return;
    }
    setImageUploading(true);
    // The local object URL is what the clerk sees until the refresh brings
    // back a signed link for the object that was just written.
    const localUrl = URL.createObjectURL(file);
    setPreviewUrl(localUrl);

    try {
      const { path, error } = await uploadVehicleImage(vehicle.school_id, vehicle.id, file);
      if (error || !path) {
        toast.error(error ?? 'The photo could not be uploaded.');
        setPreviewUrl(photoUrl);
        return;
      }

      const res = await setVehicleImage(vehicle.id, path);
      if (res.ok) {
        toast.success('Vehicle photo updated.');
        router.refresh();
      } else {
        notifyActionFailure(res, { title: 'The photo could not be saved.' });
        setPreviewUrl(photoUrl);
      }
    } finally {
      setImageUploading(false);
      if (imageInputRef.current) imageInputRef.current.value = '';
    }
  };

  return (
    <div className="space-y-6 text-xs">
      {/* SECTION: Vehicle Details Card matching Screenshot 1 */}
      <div className="border border-border bg-card rounded-none shadow-xs overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/80 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex size-8 items-center justify-center rounded-lg bg-primary/10 text-primary-strong">
              <Bus className="size-4" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-foreground">Vehicle Details</h2>
              <p className="text-[11px] text-muted-foreground">
                {isEditMode
                  ? 'Editing — nothing is saved until you press Save changes.'
                  : 'Registration, capacity and telemetry.'}
              </p>
            </div>
          </div>
          {canEdit && (
            <div className="flex items-center gap-1.5">
              {isEditMode ? (
                <>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      form.reset();
                      setIsEditMode(false);
                    }}
                    className="h-8 gap-1.5 text-xs font-semibold"
                  >
                    <X className="size-3.5" /> Cancel
                  </Button>
                  <Button
                    onClick={handleUpdateSubmit}
                    disabled={isPending}
                    className="h-8 gap-1.5 bg-emerald-600 text-xs font-semibold text-white hover:bg-emerald-700"
                  >
                    {isPending ? (
                      <Loader2 className="size-3.5 animate-spin" />
                    ) : (
                      <Save className="size-3.5" />
                    )}
                    Save changes
                  </Button>
                </>
              ) : (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setIsEditMode(true)}
                  className="h-8 gap-1.5 text-xs font-semibold"
                >
                  <Edit2 className="size-3.5" /> Edit
                </Button>
              )}
              <Button
                variant="outline"
                size="sm"
                onClick={() => setDeleteVehicleOpen(true)}
                className="h-8 w-8 border-destructive/25 p-0 text-destructive hover:bg-destructive/10"
                title="Delete vehicle"
              >
                <Trash2 className="size-3.5" />
              </Button>
            </div>
          )}
        </div>

        <div className="p-6 grid grid-cols-1 lg:grid-cols-5 gap-6 items-start">
          {/* Left photo / bus icon box — clickable in edit mode */}
          <div className="lg:col-span-1 flex flex-col items-center justify-center p-4 border border-border/60 bg-muted/20 rounded-xl min-h-[160px] gap-3">
            {/* Hidden file input */}
            <input
              ref={imageInputRef}
              type="file"
              accept=".jpg,.jpeg,.png,.webp"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) handleImageUpload(file);
              }}
            />

            {/* Avatar with camera overlay in edit mode */}
            <div
              className={cn(
                'relative size-20 rounded-full overflow-hidden border-2 border-border',
                canEdit && 'cursor-pointer group',
              )}
              onClick={() => canEdit && imageInputRef.current?.click()}
              title={canEdit ? 'Click to change photo' : undefined}
            >
              {previewUrl ? (
                <img
                  src={previewUrl}
                  alt={vehicle.registration_no}
                  className="w-full h-full object-cover"
                />
              ) : (
                <div className="w-full h-full bg-slate-200 dark:bg-slate-800 flex items-center justify-center text-slate-500">
                  <Bus className="size-9" />
                </div>
              )}

              {/* Camera overlay — visible on hover in edit mode */}
              {canEdit && (
                <div className="absolute inset-0 bg-black/50 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity">
                  {imageUploading ? (
                    <Loader2 className="size-5 text-white animate-spin" />
                  ) : (
                    <Camera className="size-5 text-white" />
                  )}
                </div>
              )}
            </div>

            <span className="font-mono font-bold text-muted-foreground text-xs text-center">
              {vehicle.registration_no}
            </span>
            <div className="flex items-center gap-1.5">
              {vehicle.is_ac && <Badge variant="secondary" className="px-1.5 py-0 rounded-md"><Snowflake className="size-2.5 mr-0.5 text-sky-500" /> AC</Badge>}
              {vehicle.gps_enabled && <Badge variant="outline" className="px-1.5 py-0 rounded-md text-emerald-600 bg-emerald-50/10 border-emerald-500/20"><MapPin className="size-2.5 mr-0.5 text-emerald-500" /> GPS</Badge>}
            </div>
            {canEdit && (
              <p className="text-[9px] text-muted-foreground/60 text-center leading-tight">
                Click photo to update
              </p>
            )}
          </div>

          {/* Right parameters grid */}
          <div className="lg:col-span-4">
            <Form {...form}>
              <form onSubmit={handleUpdateSubmit} className="space-y-4">
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  {/* Vehicle Type dropdown */}
                  <div className="space-y-1.5">
                    <Label className="text-[11px] font-semibold text-muted-foreground">Vehicle Type *</Label>
                    {isEditMode ? (
                      <Select
                        value={form.watch('make_model') || 'Bus'}
                        onValueChange={(val) => form.setValue('make_model', val)}
                      >
                        <SelectTrigger className="h-9 text-xs">
                          <SelectValue placeholder="Bus" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="Bus" className="text-xs">Bus</SelectItem>
                          <SelectItem value="MiniBus" className="text-xs">MiniBus</SelectItem>
                          <SelectItem value="Van" className="text-xs">Van</SelectItem>
                          <SelectItem value="Car" className="text-xs">Car</SelectItem>
                        </SelectContent>
                      </Select>
                    ) : (
                      <p className="text-xs font-semibold py-1.5 text-foreground">
                        {vehicle.make_model || 'Bus'}
                      </p>
                    )}
                  </div>

                  {/* Vehicle No */}
                  <div className="space-y-1.5">
                    <Label className="text-[11px] font-semibold text-muted-foreground">Vehicle No *</Label>
                    {isEditMode ? (
                      <TextField
                        control={form.control as any}
                        name="registration_no"
                        label=""
                        placeholder="KA-06-C-4758"
                        required
                      />
                    ) : (
                      <p className="text-xs font-mono font-semibold py-1.5 text-foreground">
                        {vehicle.registration_no}
                      </p>
                    )}
                  </div>

                  {/* Seating Capacity */}
                  <div className="space-y-1.5">
                    <Label className="text-[11px] font-semibold text-muted-foreground">Seating Capacity *</Label>
                    {isEditMode ? (
                      <TextField
                        control={form.control as any}
                        name="capacity"
                        label=""
                        type="number"
                        min={1}
                        required
                      />
                    ) : (
                      <p className="text-xs font-semibold py-1.5 text-foreground">
                        {vehicle.capacity || '—'}
                      </p>
                    )}
                  </div>

                  {/* Vehicle Name */}
                  <div className="space-y-1.5">
                    <Label className="text-[11px] font-semibold text-muted-foreground">Vehicle Name</Label>
                    {isEditMode ? (
                      <TextField
                        control={form.control as any}
                        name="name"
                        label=""
                        placeholder="e.g. School Bus 4"
                      />
                    ) : (
                      <p className="text-xs py-1.5 text-muted-foreground">
                        {vehicle.name || '—'}
                      </p>
                    )}
                  </div>

                  {/* Model */}
                  <div className="space-y-1.5">
                    <Label className="text-[11px] font-semibold text-muted-foreground">Model</Label>
                    {isEditMode ? (
                      <TextField
                        control={form.control as any}
                        name="model"
                        label=""
                        placeholder="e.g. Tata LP 909"
                      />
                    ) : (
                      <p className="text-xs py-1.5 text-muted-foreground">
                        {vehicle.model || '—'}
                      </p>
                    )}
                  </div>

                  {/* Speed Limit */}
                  <div className="space-y-1.5">
                    <Label className="text-[11px] font-semibold text-muted-foreground">Speed limit (K.M)</Label>
                    {isEditMode ? (
                      <TextField
                        control={form.control as any}
                        name="speed_limit"
                        label=""
                        type="number"
                        min={1}
                      />
                    ) : (
                      <p className="text-xs py-1.5 font-mono text-muted-foreground">
                        {vehicle.speed_limit !== null ? `${vehicle.speed_limit} KM/H` : '—'}
                      </p>
                    )}
                  </div>

                  {/* Type Radio buttons AC / Non-AC */}
                  <div className="space-y-1.5">
                    <Label className="text-[11px] font-semibold text-muted-foreground">Type</Label>
                    {isEditMode ? (
                      <RadioGroup
                        value={form.watch('is_ac') ? 'ac' : 'non-ac'}
                        onValueChange={(val) => form.setValue('is_ac', val === 'ac')}
                        className="flex gap-4 pt-1"
                      >
                        <div className="flex items-center gap-2">
                          <RadioGroupItem value="ac" id="r-ac" />
                          <Label htmlFor="r-ac" className="font-semibold text-muted-foreground">AC</Label>
                        </div>
                        <div className="flex items-center gap-2">
                          <RadioGroupItem value="non-ac" id="r-non-ac" />
                          <Label htmlFor="r-non-ac" className="font-semibold text-muted-foreground">Non-AC</Label>
                        </div>
                      </RadioGroup>
                    ) : (
                      <p className="text-xs py-1.5 text-foreground font-semibold">
                        {vehicle.is_ac ? 'AC' : 'Non-AC'}
                      </p>
                    )}
                  </div>

                  {/* GPS Enabled toggle */}
                  <div className="space-y-1.5">
                    <Label className="text-[11px] font-semibold text-muted-foreground">GPS</Label>
                    {isEditMode ? (
                      <div className="flex items-center gap-3 pt-1">
                        <Switch
                          checked={form.watch('gps_enabled')}
                          onCheckedChange={(val) => form.setValue('gps_enabled', val)}
                        />
                        <span className="font-semibold text-muted-foreground">
                          {form.watch('gps_enabled') ? 'Enabled' : 'Disabled'}
                        </span>
                      </div>
                    ) : (
                      <p className="text-xs py-1.5 text-foreground font-semibold">
                        {vehicle.gps_enabled ? 'Enabled' : 'Disabled'}
                      </p>
                    )}
                  </div>

                  {/* GPS IMEI No */}
                  <div className="space-y-1.5">
                    <Label className="text-[11px] font-semibold text-muted-foreground">GPS IMEI no</Label>
                    {isEditMode ? (
                      <TextField
                        control={form.control as any}
                        name="gps_imei"
                        label=""
                        placeholder="IMEI number"
                        disabled={!form.watch('gps_enabled')}
                      />
                    ) : (
                      <p className="text-xs font-mono py-1.5 text-muted-foreground">
                        {vehicle.gps_imei || '—'}
                      </p>
                    )}
                  </div>
                </div>

                {/* Show advanced toggle (regulatory expiries and notes) */}
                <button
                  type="button"
                  onClick={() => setShowAdvanced(!showAdvanced)}
                  className="text-primary-strong font-semibold hover:underline block pt-2 text-[11px]"
                >
                  {showAdvanced ? '— Hide advanced details' : '+ Show advanced details'}
                </button>

                {/* Advanced block — always rendered, visibility controlled by CSS */}
                <div className={`border-t border-border/40 pt-4 grid grid-cols-1 md:grid-cols-2 gap-4 ${showAdvanced ? 'block' : 'hidden'}`}>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <Label className="text-[10px] uppercase font-bold text-muted-foreground">Fitness Expiry</Label>
                      {isEditMode ? (
                        <Input type="date" {...form.register('fitness_expiry')} className="h-8 text-xs mt-1" />
                      ) : (
                        <p className="font-mono mt-1 text-xs">{formatDate(vehicle.fitness_expiry)}</p>
                      )}
                    </div>
                    <div>
                      <Label className="text-[10px] uppercase font-bold text-muted-foreground">Insurance Expiry</Label>
                      {isEditMode ? (
                        <Input type="date" {...form.register('insurance_expiry')} className="h-8 text-xs mt-1" />
                      ) : (
                        <p className="font-mono mt-1 text-xs">{formatDate(vehicle.insurance_expiry)}</p>
                      )}
                    </div>
                    <div>
                      <Label className="text-[10px] uppercase font-bold text-muted-foreground">Permit Expiry</Label>
                      {isEditMode ? (
                        <Input type="date" {...form.register('permit_expiry')} className="h-8 text-xs mt-1" />
                      ) : (
                        <p className="font-mono mt-1 text-xs">{formatDate(vehicle.permit_expiry)}</p>
                      )}
                    </div>
                    <div>
                      <Label className="text-[10px] uppercase font-bold text-muted-foreground">Pollution Expiry</Label>
                      {isEditMode ? (
                        <Input type="date" {...form.register('pollution_expiry')} className="h-8 text-xs mt-1" />
                      ) : (
                        <p className="font-mono mt-1 text-xs">{formatDate(vehicle.pollution_expiry)}</p>
                      )}
                    </div>
                  </div>

                  <div className="space-y-1">
                    <Label className="text-[10px] uppercase font-bold text-muted-foreground">Notes</Label>
                    {isEditMode ? (
                      <textarea
                        {...form.register('notes')}
                        rows={3}
                        className="w-full border border-input rounded-md p-2 text-xs bg-transparent mt-1"
                      />
                    ) : (
                      <p className="text-muted-foreground italic mt-1 leading-relaxed">
                        {vehicle.notes || 'No administrative notes recorded.'}
                      </p>
                    )}
                  </div>
                </div>
              </form>
            </Form>
          </div>
        </div>
      </div>

      {/* Delete Vehicle Confirm */}
      <ConfirmDialog
        open={deleteVehicleOpen}
        onOpenChange={setDeleteVehicleOpen}
        title="Delete Vehicle?"
        description={`Are you sure you want to delete vehicle "${vehicle.registration_no}"? Mapped routes stops will clear vehicle association.`}
        confirmLabel={isPending ? 'Deleting...' : 'Delete'}
        destructive
        onConfirm={handleDeleteVehicle}
      />

    </div>
  );
}
