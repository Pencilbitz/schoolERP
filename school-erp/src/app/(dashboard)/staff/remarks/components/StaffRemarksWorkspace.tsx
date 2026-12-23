'use client';

import { useState, useMemo, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import {
  Search,
  Plus,
  Info,
  Download,
  Filter,
  RefreshCw,
  ChevronLeft,
  ChevronRight,
  ChevronsUpDown,
  ArrowUp,
  ArrowDown,
  Eye,
  Trash2,
  Pencil,
  Award,
  AlertTriangle,
  CheckCircle2,
  MessageSquare,
  Star,
  Upload,
  X,
  UserPlus,
  Sparkles,
  ArrowRight,
  ArrowLeft,
  Loader2,
  Image as ImageIcon,
  ListFilter,
  Users,
  CalendarDays,
} from '@/components/icon-set';
import { toast } from 'sonner';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { Separator } from '@/components/ui/separator';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { EmptyState } from '@/components/shared/states';
import { StatCard } from '@/components/shared/stat-card';
import { useTransition } from '@/hooks/use-transition';
import { formatDate, initials } from '@/lib/format';
import { cn } from '@/lib/utils';
import {
  createStaffRemarkWithDetails,
  updateStaffRemarkWithDetails,
  deleteStaffRemark,
  createStaffRemarkCategory,
} from '../services/staffRemarkService';

interface StaffSummaryItem {
  id: string;
  fullName: string;
  employeeId: string;
  department: string;
  designation: string;
  avatarUrl: string | null;
  academicYear: string;
  totalRemarks: number;
  averageScore: number;
  highestScore: number;
  latestRemarkDate: string | null;
  remarks: any[];
}

interface StaffOption {
  id: string;
  fullName: string;
  employeeId: string;
  department: string;
  designation: string;
  avatarUrl: string | null;
}

type SortField = 'fullName' | 'totalRemarks' | 'averageScore' | 'latestRemarkDate';

/* -------------------------------------------------------------------------- */
/* Vocabulary                                                                  */
/* -------------------------------------------------------------------------- */

/**
 * One table of remark types, read by the badge, the filter and the form alike.
 *
 * It used to be a `switch` returning hand-rolled `bg-emerald-100 text-emerald-800`
 * spans — five copies of the same chip, none of which had a dark-mode colour, so
 * the whole column went black-on-black the moment the theme flipped. Tones now
 * come from the badge variants, which are defined against the theme tokens.
 */
const REMARK_TYPES = {
  appreciation: { label: 'Appreciation', icon: Award, variant: 'success' },
  warning: { label: 'Warning', icon: AlertTriangle, variant: 'destructive' },
  performance: { label: 'Performance', icon: CheckCircle2, variant: 'info' },
  observation: { label: 'Observation', icon: MessageSquare, variant: 'default' },
  general: { label: 'General', icon: MessageSquare, variant: 'secondary' },
} as const;

type RemarkTypeKey = keyof typeof REMARK_TYPES;

function remarkTypeMeta(type: string | null | undefined) {
  return REMARK_TYPES[(type ?? 'general') as RemarkTypeKey] ?? REMARK_TYPES.general;
}

function RemarkTypeBadge({ type }: { type: string | null | undefined }) {
  const meta = remarkTypeMeta(type);
  const Icon = meta.icon;
  return (
    <Badge variant={meta.variant}>
      <Icon aria-hidden />
      {meta.label}
    </Badge>
  );
}

/**
 * Five stars, filled to the score. A number in a column of numbers has to be
 * read; a row of stars is counted by the eye before it is read, which is the
 * whole point of putting a score in a table.
 */
function StarScore({ score }: { score: number }) {
  const value = Math.max(0, Math.min(5, Math.round(score || 0)));
  return (
    <span className="inline-flex items-center gap-0.5" title={`${value} out of 5`}>
      {[1, 2, 3, 4, 5].map((step) => (
        <Star
          key={step}
          aria-hidden
          className={cn(
            'size-3.5',
            step <= value ? 'fill-warning text-warning' : 'fill-transparent text-border',
          )}
        />
      ))}
      <span className="sr-only">{value} out of 5</span>
    </span>
  );
}

/** The averaged form — a fraction cannot be drawn in whole stars. */
function ScorePill({ score, className }: { score: number; className?: string }) {
  const tone = score >= 4 ? 'success' : score >= 3 ? 'warning' : 'destructive';
  return (
    <Badge variant={tone} className={cn('tabular-nums', className)}>
      <Star className="fill-current" aria-hidden />
      {score} / 5
    </Badge>
  );
}

function StaffIdentity({
  name,
  employeeId,
  avatarUrl,
  meta,
}: {
  name: string;
  employeeId: string;
  avatarUrl?: string | null;
  meta?: string | null;
}) {
  return (
    <div className="flex min-w-0 items-center gap-3">
      <Avatar className="size-9 shrink-0 border border-border">
        {avatarUrl && <AvatarImage src={avatarUrl} alt="" />}
        <AvatarFallback className="text-xs font-semibold">{initials(name)}</AvatarFallback>
      </Avatar>
      <div className="min-w-0">
        <p className="truncate text-sm font-medium text-foreground">{name}</p>
        <p className="truncate text-xs text-muted-foreground">
          <span className="font-mono">{employeeId}</span>
          {meta ? ` · ${meta}` : ''}
        </p>
      </div>
    </div>
  );
}

/** Shared column chrome, so the two tables cannot drift apart. */
function Th({
  children,
  className,
  align = 'left',
  onSort,
  active,
  ascending,
}: {
  children: React.ReactNode;
  className?: string;
  align?: 'left' | 'center' | 'right';
  onSort?: () => void;
  active?: boolean;
  ascending?: boolean;
}) {
  const alignment =
    align === 'center' ? 'justify-center text-center' : align === 'right' ? 'justify-end text-right' : 'justify-start';

  const content = (
    <span className={cn('flex items-center gap-1', alignment)}>
      <span className="eyebrow">{children}</span>
      {onSort &&
        (active ? (
          ascending ? (
            <ArrowUp className="size-3 text-primary-strong" aria-hidden />
          ) : (
            <ArrowDown className="size-3 text-primary-strong" aria-hidden />
          )
        ) : (
          <ChevronsUpDown className="size-3 text-muted-foreground/60" aria-hidden />
        ))}
    </span>
  );

  return (
    <th
      scope="col"
      aria-sort={onSort ? (active ? (ascending ? 'ascending' : 'descending') : 'none') : undefined}
      className={cn('px-4 py-2.5 align-middle whitespace-nowrap', className)}
    >
      {onSort ? (
        <button
          type="button"
          onClick={onSort}
          className="w-full rounded-sm transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          {content}
        </button>
      ) : (
        content
      )}
    </th>
  );
}

/**
 * The pager was written out twice, once under each table, and the two copies had
 * already started to disagree about spacing. It is one component now.
 */
function TablePager({
  page,
  setPage,
  pageSize,
  setPageSize,
  totalRows,
  totalPages,
}: {
  page: number;
  setPage: (next: number) => void;
  pageSize: number;
  setPageSize: (next: number) => void;
  totalRows: number;
  totalPages: number;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 border-t border-border bg-surface/50 px-4 py-3 text-xs text-muted-foreground">
      <div className="flex items-center gap-2">
        <span>Rows per page</span>
        <Select
          value={String(pageSize)}
          onValueChange={(val) => {
            setPageSize(Number(val));
            setPage(1);
          }}
        >
          <SelectTrigger size="sm" className="w-[4.5rem]">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {[10, 25, 50, 100].map((size) => (
              <SelectItem key={size} value={String(size)}>
                {size}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="flex items-center gap-3">
        <span className="tabular-nums">
          {totalRows > 0
            ? `${(page - 1) * pageSize + 1}–${Math.min(page * pageSize, totalRows)} of ${totalRows}`
            : 'No records'}
        </span>

        <div className="flex items-center gap-1">
          <Button
            variant="outline"
            size="icon-sm"
            disabled={page <= 1}
            onClick={() => setPage(page - 1)}
            aria-label="Previous page"
          >
            <ChevronLeft aria-hidden />
          </Button>
          <span className="min-w-[4.5rem] text-center tabular-nums">
            Page {page} / {totalPages}
          </span>
          <Button
            variant="outline"
            size="icon-sm"
            disabled={page >= totalPages}
            onClick={() => setPage(page + 1)}
            aria-label="Next page"
          >
            <ChevronRight aria-hidden />
          </Button>
        </div>
      </div>
    </div>
  );
}

function FilterChip({ label, value, onClear }: { label: string; value: string; onClear: () => void }) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-md border border-border bg-card py-0.5 pr-1 pl-2 text-xs">
      <span className="text-muted-foreground">{label}</span>
      <span className="font-medium text-foreground">{value}</span>
      <button
        type="button"
        onClick={onClear}
        aria-label={`Clear ${label} filter`}
        className="rounded-sm p-0.5 text-muted-foreground transition-colors hover:bg-destructive-subtle hover:text-destructive focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      >
        <X className="size-3" aria-hidden />
      </button>
    </span>
  );
}

/* -------------------------------------------------------------------------- */
/* Workspace                                                                   */
/* -------------------------------------------------------------------------- */

export function StaffRemarksWorkspace({
  staffSummaryList,
  allRemarks,
  staffOptions,
  categories = [],
  departments,
  designations,
  currentAcademicYear,
}: {
  staffSummaryList: StaffSummaryItem[];
  allRemarks: any[];
  staffOptions: StaffOption[];
  categories?: any[];
  departments: string[];
  designations: string[];
  currentAcademicYear: string;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  // View Mode: 'remarks' (All Remarks Log View) vs 'staff' (Staff Summary View)
  const [viewMode, setViewMode] = useState<'remarks' | 'staff'>(allRemarks.length > 0 ? 'remarks' : 'staff');

  // Search & Sorting
  const [searchTerm, setSearchTerm] = useState('');
  const [sortField, setSortField] = useState<SortField>('fullName');
  const [sortAsc, setSortAsc] = useState(true);

  // Pagination
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);

  // Filter Drawer / Modal State
  const [filterOpen, setFilterOpen] = useState(false);
  const [typeFilter, setTypeFilter] = useState('all');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [departmentFilter, setDepartmentFilter] = useState('all');
  const [designationFilter, setDesignationFilter] = useState('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  // 2-Step Add / Edit Remark Modal State
  const [addOpen, setAddOpen] = useState(false);
  const [step, setStep] = useState<1 | 2>(1);
  const [editingRemarkId, setEditingRemarkId] = useState<string | null>(null);

  // Form Fields
  const [targetStaffId, setTargetStaffId] = useState('');
  const [remarkType, setRemarkType] = useState('appreciation');
  const [category, setCategory] = useState('Academic');
  const [score, setScore] = useState(5);
  const [subject, setSubject] = useState('');
  const [eventDate, setEventDate] = useState(new Date().toISOString().split('T')[0]);
  const [description, setDescription] = useState('');
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [taggedStaffIds, setTaggedStaffIds] = useState<string[]>([]);
  const [tagSearchTerm, setTagSearchTerm] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  // View Staff Remark Details Drawer
  const [viewStaff, setViewStaff] = useState<StaffSummaryItem | null>(null);

  // Image Fullscreen Preview Modal
  const [previewImage, setPreviewImage] = useState<{ url: string; title: string } | null>(null);

  // Delete confirmation — a browser `confirm()` used to stand here, which is the
  // one dialog on the screen the theme cannot reach.
  const [deleteTarget, setDeleteTarget] = useState<{ id: string; subject: string } | null>(null);

  // Quick Add Category Modal / Inline State
  const [categoriesList, setCategoriesList] = useState<any[]>(categories);
  const [isQuickCategoryOpen, setIsQuickCategoryOpen] = useState(false);
  const [quickCategoryName, setQuickCategoryName] = useState('');
  const [quickCategoryError, setQuickCategoryError] = useState<string | null>(null);

  useEffect(() => {
    setCategoriesList(categories);
  }, [categories]);

  // Unique categories list to prevent duplicate dropdown values
  const uniqueCategories = useMemo(() => {
    const seen = new Set<string>();
    const list: any[] = [];
    (categoriesList || []).forEach((cat: any) => {
      const catName = typeof cat === 'string' ? cat : cat?.name;
      if (catName && !seen.has(catName.toLowerCase())) {
        seen.add(catName.toLowerCase());
        list.push(cat);
      }
    });
    return list;
  }, [categoriesList]);

  /**
   * Department and designation live on the staff row, not on the remark, so the
   * log view used to ignore both filters while still drawing their chips — a
   * filter that says it is on and does nothing. The join fixes that, and gives
   * the log its avatars at the same time.
   */
  const staffMetaById = useMemo(() => {
    const map = new Map<string, StaffOption>();
    staffOptions.forEach((s) => map.set(s.id, s));
    return map;
  }, [staffOptions]);

  const handleCreateQuickCategory = () => {
    const trimmed = quickCategoryName.trim();
    if (!trimmed) {
      setQuickCategoryError('Category name is required.');
      return;
    }

    // Check duplicate
    const isDup = categoriesList.some((c: any) => {
      const n = typeof c === 'string' ? c : c?.name;
      return n && n.toLowerCase() === trimmed.toLowerCase();
    });

    if (isDup) {
      setQuickCategoryError(`Category "${trimmed}" already exists.`);
      return;
    }

    setQuickCategoryError(null);
    startTransition(async () => {
      try {
        const created = await createStaffRemarkCategory({ name: trimmed });
        const newCat = {
          id: created.id || 'cat-' + Date.now(),
          name: trimmed,
          status: 'active',
        };
        setCategoriesList((prev) => [...prev, newCat]);
        setCategory(trimmed);
        setQuickCategoryName('');
        setIsQuickCategoryOpen(false);
        toast.success(`Category "${trimmed}" added & selected!`);
        router.refresh();
      } catch (err: any) {
        setQuickCategoryError(err.message || 'Failed to add category');
      }
    });
  };

  // Active Filters Count
  const activeFiltersCount = useMemo(() => {
    let count = 0;
    if (typeFilter !== 'all') count++;
    if (categoryFilter !== 'all') count++;
    if (departmentFilter !== 'all') count++;
    if (designationFilter !== 'all') count++;
    if (dateFrom) count++;
    if (dateTo) count++;
    return count;
  }, [typeFilter, categoryFilter, departmentFilter, designationFilter, dateFrom, dateTo]);

  const clearAllFilters = () => {
    setTypeFilter('all');
    setCategoryFilter('all');
    setDepartmentFilter('all');
    setDesignationFilter('all');
    setDateFrom('');
    setDateTo('');
  };

  // Filter Remarks Log View
  const filteredAllRemarks = useMemo(() => {
    return allRemarks.filter((r) => {
      if (typeFilter !== 'all' && r.remark_type !== typeFilter) return false;
      if (categoryFilter !== 'all' && r.category !== categoryFilter) return false;
      if (dateFrom && r.event_date < dateFrom) return false;
      if (dateTo && r.event_date > dateTo) return false;

      if (departmentFilter !== 'all' || designationFilter !== 'all') {
        const meta = staffMetaById.get(r.staff_id);
        if (departmentFilter !== 'all' && meta?.department !== departmentFilter) return false;
        if (designationFilter !== 'all' && meta?.designation !== designationFilter) return false;
      }

      if (searchTerm.trim()) {
        const q = searchTerm.toLowerCase();
        const matchesStaff = r.targetStaffName?.toLowerCase().includes(q);
        const matchesEmp = r.targetEmployeeId?.toLowerCase().includes(q);
        const matchesSubject = r.subject?.toLowerCase().includes(q);
        const matchesDesc = r.description?.toLowerCase().includes(q);
        const matchesCategory = r.category?.toLowerCase().includes(q);
        if (!matchesStaff && !matchesEmp && !matchesSubject && !matchesDesc && !matchesCategory) return false;
      }
      return true;
    });
  }, [
    allRemarks,
    typeFilter,
    categoryFilter,
    departmentFilter,
    designationFilter,
    dateFrom,
    dateTo,
    searchTerm,
    staffMetaById,
  ]);

  // Filter Staff Summary View
  const filteredStaffList = useMemo(() => {
    return staffSummaryList.filter((s) => {
      if (departmentFilter !== 'all' && s.department !== departmentFilter) return false;
      if (designationFilter !== 'all' && s.designation !== designationFilter) return false;

      if (typeFilter !== 'all' || categoryFilter !== 'all' || dateFrom || dateTo) {
        const hasMatchingRemark = s.remarks.some((r) => {
          if (typeFilter !== 'all' && r.remark_type !== typeFilter) return false;
          if (categoryFilter !== 'all' && r.category !== categoryFilter) return false;
          if (dateFrom && r.event_date < dateFrom) return false;
          if (dateTo && r.event_date > dateTo) return false;
          return true;
        });
        if (!hasMatchingRemark) return false;
      }

      if (searchTerm.trim()) {
        const q = searchTerm.toLowerCase();
        const matchesName = s.fullName.toLowerCase().includes(q);
        const matchesEmp = s.employeeId.toLowerCase().includes(q);
        const matchesDept = s.department.toLowerCase().includes(q);
        const matchesRemarkText = s.remarks.some(
          (r) =>
            r.subject?.toLowerCase().includes(q) ||
            r.description?.toLowerCase().includes(q)
        );
        if (!matchesName && !matchesEmp && !matchesDept && !matchesRemarkText) return false;
      }

      return true;
    });
  }, [
    staffSummaryList,
    departmentFilter,
    designationFilter,
    typeFilter,
    categoryFilter,
    dateFrom,
    dateTo,
    searchTerm,
  ]);

  // Sort Staff List
  const sortedStaffList = useMemo(() => {
    return [...filteredStaffList].sort((a, b) => {
      let valA: string | number = a[sortField] ?? '';
      let valB: string | number = b[sortField] ?? '';
      if (typeof valA === 'string') valA = valA.toLowerCase();
      if (typeof valB === 'string') valB = valB.toLowerCase();

      if (valA < valB) return sortAsc ? -1 : 1;
      if (valA > valB) return sortAsc ? 1 : -1;
      return 0;
    });
  }, [filteredStaffList, sortField, sortAsc]);

  /**
   * The headline figures follow the filters rather than the whole table. A
   * "Warnings: 4" that never moves while you narrow to one department is a
   * decoration; one that answers the question you just asked is a report.
   */
  const stats = useMemo(() => {
    const total = filteredAllRemarks.length;
    const appreciations = filteredAllRemarks.filter((r) => r.remark_type === 'appreciation').length;
    const warnings = filteredAllRemarks.filter((r) => r.remark_type === 'warning').length;
    const average =
      total > 0
        ? Number((filteredAllRemarks.reduce((sum, r) => sum + (r.score || 5), 0) / total).toFixed(1))
        : 0;
    return { total, appreciations, warnings, average };
  }, [filteredAllRemarks]);

  // Active Rows for Current View Mode
  const totalRows = viewMode === 'remarks' ? filteredAllRemarks.length : sortedStaffList.length;
  const totalPages = Math.ceil(totalRows / pageSize) || 1;

  // A filter that empties the tail of the list must not leave the reader parked
  // on a page that no longer exists. Clamped on read rather than corrected in an
  // effect, so the list never renders blank for one frame on its way back.
  const safePage = Math.min(page, totalPages);

  const paginatedRemarksLog = useMemo(() => {
    const start = (safePage - 1) * pageSize;
    return filteredAllRemarks.slice(start, start + pageSize);
  }, [filteredAllRemarks, safePage, pageSize]);

  const paginatedStaffSummary = useMemo(() => {
    const start = (safePage - 1) * pageSize;
    return sortedStaffList.slice(start, start + pageSize);
  }, [sortedStaffList, safePage, pageSize]);

  // Sort Handler
  const toggleSort = (field: SortField) => {
    if (sortField === field) {
      setSortAsc(!sortAsc);
    } else {
      setSortField(field);
      setSortAsc(true);
    }
  };

  // Open 2-Step Add Remark Modal
  const handleOpenAdd = (presetStaffId?: string) => {
    setEditingRemarkId(null);
    const defaultId = presetStaffId || (staffOptions.length > 0 ? staffOptions[0].id : '');
    setTargetStaffId(defaultId);
    setRemarkType('appreciation');
    setCategory('Academic');
    setScore(5);
    setSubject('');
    setEventDate(new Date().toISOString().split('T')[0]);
    setDescription('');
    setImageUrl(null);
    setTaggedStaffIds([]);
    setFormError(null);
    setStep(1);
    setAddOpen(true);
  };

  // Open Edit Remark Modal
  const handleOpenEditRemark = (remark: any) => {
    setEditingRemarkId(remark.id);
    setTargetStaffId(remark.staff_id);
    setRemarkType(remark.remark_type || 'general');
    setCategory(remark.category || 'General');
    setScore(remark.score || 5);
    setSubject(remark.subject || '');
    setEventDate(remark.event_date || new Date().toISOString().split('T')[0]);
    setDescription(remark.description || '');
    setImageUrl(remark.image_url || null);
    setTaggedStaffIds((remark.taggedStaffMembers || []).map((t: any) => t.id));
    setFormError(null);
    setStep(1);
    setAddOpen(true);
  };

  // Step 1 -> Step 2 Validation & Transition
  const handleNextStep = (e: React.FormEvent) => {
    e.preventDefault();
    let activeStaffId = targetStaffId;
    if (!activeStaffId && staffOptions.length > 0) {
      activeStaffId = staffOptions[0].id;
      setTargetStaffId(activeStaffId);
    }
    if (!activeStaffId) {
      setFormError('Please select a staff member.');
      return;
    }
    if (!subject.trim()) {
      setFormError('Subject is required.');
      return;
    }
    if (subject.trim().length > 40) {
      setFormError('Subject cannot exceed 40 characters.');
      return;
    }
    if (!eventDate) {
      setFormError('Event date is required.');
      return;
    }

    setFormError(null);
    setStep(2);
  };

  // Drag & Drop Image File Handler
  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (file.size > 5 * 1024 * 1024) {
      toast.error('File size exceeds 5MB limit.');
      return;
    }

    const reader = new FileReader();
    reader.onload = (event) => {
      const base64 = event.target?.result as string;
      setImageUrl(base64);
      toast.success('Image attached successfully.');
    };
    reader.readAsDataURL(file);
  };

  // Final Form Submission (Step 2 Confirm)
  const handleConfirmSubmit = () => {
    setFormError(null);
    const selectedCatObj = categories.find((c: any) => (typeof c === 'string' ? c : c.name) === category);
    const categoryId = selectedCatObj && typeof selectedCatObj !== 'string' ? selectedCatObj.id : undefined;

    startTransition(async () => {
      try {
        if (editingRemarkId) {
          await updateStaffRemarkWithDetails(editingRemarkId, {
            staffId: targetStaffId,
            remarkType,
            category,
            categoryId,
            score,
            subject,
            eventDate,
            description,
            imageUrl,
            taggedStaffIds,
          });
          toast.success('Staff remark updated.');
        } else {
          await createStaffRemarkWithDetails({
            staffId: targetStaffId,
            remarkType,
            category,
            categoryId,
            score,
            subject,
            eventDate,
            description,
            imageUrl,
            taggedStaffIds,
          });
          toast.success('Staff remark added.');
        }

        setAddOpen(false);
        router.refresh();
      } catch (err: any) {
        const msg = typeof err === 'string' ? err : err?.message || 'Failed to submit remark';
        setFormError(msg);
        toast.error(msg);
      }
    });
  };

  // Delete Remark Handler
  const handleDeleteRemarkItem = async (remarkId: string) => {
    try {
      await deleteStaffRemark(remarkId);
      toast.success('Remark deleted.');
      router.refresh();
      if (viewStaff) {
        setViewStaff((prev) =>
          prev ? { ...prev, remarks: prev.remarks.filter((r) => r.id !== remarkId) } : null
        );
      }
    } catch (err: any) {
      toast.error(err.message || 'Failed to delete remark');
    }
  };

  // Export CSV Handler
  const handleExport = () => {
    const csvData =
      viewMode === 'remarks'
        ? filteredAllRemarks.map(
            (r) =>
              `"${r.targetStaffName}","${r.targetEmployeeId}","${r.remark_type}","${r.category}","${r.score}","${r.subject}","${r.event_date}"`
          )
        : filteredStaffList.map(
            (s) =>
              `"${s.fullName}","${s.employeeId}","${s.department}","${s.designation}","${s.totalRemarks}","${s.averageScore}","${s.academicYear}"`
          );

    const headers =
      viewMode === 'remarks'
        ? 'Staff Name,Emp ID,Remark Type,Category,Score,Subject,Event Date'
        : 'Staff Name,Emp ID,Department,Designation,Total Remarks,Average Score,Academic Year';

    const csvContent = 'data:text/csv;charset=utf-8,' + [headers].concat(csvData).join('\n');
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encodedUri);
    link.setAttribute('download', `staff_remarks_export.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    toast.success('Export downloaded.');
  };

  // Tag Staff Search Filter
  const availableTagOptions = useMemo(() => {
    return staffOptions.filter(
      (s) => s.id !== targetStaffId && !taggedStaffIds.includes(s.id)
    );
  }, [staffOptions, targetStaffId, taggedStaffIds]);

  const filteredTagOptions = useMemo(() => {
    if (!tagSearchTerm.trim()) return availableTagOptions;
    const q = tagSearchTerm.toLowerCase();
    return availableTagOptions.filter(
      (s) => s.fullName.toLowerCase().includes(q) || s.employeeId.toLowerCase().includes(q)
    );
  }, [availableTagOptions, tagSearchTerm]);

  const emptyAction = (
    <Button size="sm" onClick={() => handleOpenAdd()}>
      <Plus aria-hidden />
      Add staff remark
    </Button>
  );

  return (
    <TooltipProvider delayDuration={200}>
      <div className="space-y-5">
        {/* Headline figures — the filtered picture, at a glance. */}
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4 2xl:grid-fill-4">
          <StatCard
            index={0}
            label="Remarks"
            value={stats.total}
            hint={
              stats.total === allRemarks.length
                ? `${staffSummaryList.length} staff on record`
                : `filtered from ${allRemarks.length}`
            }
            icon={MessageSquare}
            tone="primary"
          />
          <StatCard
            index={1}
            label="Appreciations"
            value={stats.appreciations}
            hint="awards and commendations"
            icon={Award}
            tone="success"
          />
          <StatCard
            index={2}
            label="Warnings"
            value={stats.warnings}
            hint="issues raised"
            icon={AlertTriangle}
            tone="destructive"
          />
          <StatCard
            index={3}
            label="Average score"
            value={stats.total > 0 ? `${stats.average} / 5` : '—'}
            hint={`Academic year ${currentAcademicYear}`}
            icon={Star}
            tone="warning"
          />
        </div>

        {/* Toolbar */}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-card border border-card-border bg-card shadow-[var(--card-shadow)] p-2.5">
          <Tabs
            className="min-w-0 max-w-full"
            value={viewMode}
            onValueChange={(val) => {
              setViewMode(val as 'remarks' | 'staff');
              setPage(1);
            }}
          >
            <TabsList className="no-scrollbar max-w-full justify-start overflow-x-auto">
              <TabsTrigger value="remarks">
                <ListFilter aria-hidden />
                Remarks log
                <Badge variant="secondary" className="ml-1 tabular-nums">
                  {allRemarks.length}
                </Badge>
              </TabsTrigger>
              <TabsTrigger value="staff">
                <Users aria-hidden />
                Staff summary
                <Badge variant="secondary" className="ml-1 tabular-nums">
                  {staffSummaryList.length}
                </Badge>
              </TabsTrigger>
            </TabsList>
          </Tabs>

          <div className="relative min-w-[14rem] flex-1">
            <Search className="absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <Input
              placeholder={
                viewMode === 'remarks' ? 'Search remarks, staff, employee ID…' : 'Search staff, department…'
              }
              value={searchTerm}
              onChange={(e) => {
                setSearchTerm(e.target.value);
                setPage(1);
              }}
              className="h-9 pl-8"
              aria-label="Search staff remarks"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" size="sm" onClick={() => setFilterOpen(true)}>
              <Filter aria-hidden />
              Filters
              {activeFiltersCount > 0 && (
                <Badge variant="solid" className="ml-0.5 tabular-nums">
                  {activeFiltersCount}
                </Badge>
              )}
            </Button>

            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  onClick={() => router.refresh()}
                  aria-label="Refresh"
                >
                  <RefreshCw aria-hidden />
                </Button>
              </TooltipTrigger>
              <TooltipContent>Refresh</TooltipContent>
            </Tooltip>

            <Separator orientation="vertical" className="h-6" />

            <Button variant="outline" size="sm" onClick={handleExport}>
              <Download aria-hidden />
              Export
            </Button>

            <Button size="sm" onClick={() => handleOpenAdd()}>
              <Plus aria-hidden />
              Add remark
            </Button>

            <Popover>
              <PopoverTrigger asChild>
                <Button variant="ghost" size="icon-sm" aria-label="About this module">
                  <Info aria-hidden />
                </Button>
              </PopoverTrigger>
              <PopoverContent className="w-72 space-y-1.5 text-sm" align="end">
                <p className="font-semibold">Staff remarks</p>
                <p className="text-muted-foreground">
                  Appreciations, warnings, performance notes and their attachments, logged against an
                  employee and scored out of five. Categories are maintained in{' '}
                  <a
                    href="/settings/staff-remark"
                    target="_blank"
                    rel="noreferrer"
                    className="font-medium text-primary-strong underline-offset-4 hover:underline"
                  >
                    Settings → Remark categories
                  </a>
                  .
                </p>
              </PopoverContent>
            </Popover>
          </div>
        </div>

        {/* Active Filter Chips */}
        {activeFiltersCount > 0 && (
          <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-surface/60 px-3 py-2">
            <span className="eyebrow">Filters</span>
            {typeFilter !== 'all' && (
              <FilterChip label="Type" value={remarkTypeMeta(typeFilter).label} onClear={() => setTypeFilter('all')} />
            )}
            {categoryFilter !== 'all' && (
              <FilterChip label="Category" value={categoryFilter} onClear={() => setCategoryFilter('all')} />
            )}
            {departmentFilter !== 'all' && (
              <FilterChip label="Department" value={departmentFilter} onClear={() => setDepartmentFilter('all')} />
            )}
            {designationFilter !== 'all' && (
              <FilterChip label="Designation" value={designationFilter} onClear={() => setDesignationFilter('all')} />
            )}
            {dateFrom && <FilterChip label="From" value={formatDate(dateFrom)} onClear={() => setDateFrom('')} />}
            {dateTo && <FilterChip label="To" value={formatDate(dateTo)} onClear={() => setDateTo('')} />}
            <Button variant="ghost" size="sm" onClick={clearAllFilters} className="ml-auto h-7 text-xs">
              Clear all
            </Button>
          </div>
        )}

        {/* Main Table: Remarks Log View */}
        {viewMode === 'remarks' ? (
          <div className="overflow-hidden rounded-card border border-card-border bg-card shadow-[var(--card-shadow)]">
            {paginatedRemarksLog.length === 0 ? (
              <EmptyState
                icon={MessageSquare}
                title="No staff remarks found"
                description={
                  allRemarks.length > 0
                    ? 'Nothing matches this search and filter combination. Widen the filters, or log a new remark.'
                    : 'Nothing has been logged yet. Appreciations, warnings and performance notes will appear here.'
                }
                action={emptyAction}
                className="rounded-none border-0 bg-transparent py-16"
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left">
                  <thead className="border-b border-border bg-surface">
                    <tr>
                      <Th className="min-w-[13rem]">Staff member</Th>
                      <Th className="min-w-[20rem]">Remark</Th>
                      <Th align="center" className="min-w-[7.5rem]">Score</Th>
                      <Th className="min-w-[7rem]">Event date</Th>
                      <Th align="center" className="min-w-[5rem]">Photo</Th>
                      <Th align="right" className="min-w-[5.5rem]">Actions</Th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {paginatedRemarksLog.map((r) => {
                      const meta = staffMetaById.get(r.staff_id);
                      return (
                        <tr key={r.id} className="transition-colors hover:bg-accent/25">
                          <td className="px-4 py-3 align-top">
                            <StaffIdentity
                              name={r.targetStaffName}
                              employeeId={r.targetEmployeeId}
                              avatarUrl={meta?.avatarUrl}
                              meta={meta?.department}
                            />
                          </td>

                          <td className="px-4 py-3 align-top">
                            <div className="max-w-xl space-y-1.5">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <RemarkTypeBadge type={r.remark_type} />
                                <Badge variant="outline">{r.category || 'General'}</Badge>
                              </div>
                              <p className="text-sm font-medium text-foreground">{r.subject}</p>
                              {r.description && (
                                <p className="line-clamp-2 text-xs leading-relaxed text-muted-foreground">
                                  {r.description}
                                </p>
                              )}
                              {r.taggedStaffMembers && r.taggedStaffMembers.length > 0 && (
                                <div className="flex flex-wrap items-center gap-1 pt-0.5">
                                  <span className="text-xs text-muted-foreground">Also tagged:</span>
                                  {r.taggedStaffMembers.map((t: any) => (
                                    <Badge key={t.id} variant="ghost" className="ring-border ring-1">
                                      {t.fullName}
                                    </Badge>
                                  ))}
                                </div>
                              )}
                            </div>
                          </td>

                          <td className="px-4 py-3 text-center align-top">
                            <StarScore score={r.score || 5} />
                          </td>

                          <td className="px-4 py-3 align-top text-sm whitespace-nowrap tabular-nums">
                            {formatDate(r.event_date)}
                          </td>

                          <td className="px-4 py-3 text-center align-top">
                            {r.image_url ? (
                              <button
                                type="button"
                                onClick={() =>
                                  setPreviewImage({
                                    url: r.image_url!,
                                    title: `${r.targetStaffName} — ${r.subject}`,
                                  })
                                }
                                className="group relative mx-auto block size-10 overflow-hidden rounded-md border border-border transition-colors hover:border-primary focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                                aria-label="View attachment"
                              >
                                {/* eslint-disable-next-line @next/next/no-img-element */}
                                <img src={r.image_url} alt="" className="size-full object-cover" />
                                <span className="absolute inset-0 flex items-center justify-center bg-overlay opacity-0 transition-opacity group-hover:opacity-100">
                                  <Eye className="size-4 text-white" aria-hidden />
                                </span>
                              </button>
                            ) : (
                              <span className="text-sm text-muted-foreground" title="No attachment">
                                —<span className="sr-only">No attachment</span>
                              </span>
                            )}
                          </td>

                          <td className="px-4 py-3 text-right align-top">
                            <div className="flex items-center justify-end gap-1">
                              <Tooltip>
                                <TooltipTrigger asChild>
                                  <Button
                                    variant="ghost"
                                    size="icon-sm"
                                    onClick={() => handleOpenEditRemark(r)}
                                    aria-label="Edit remark"
                                  >
                                    <Pencil aria-hidden />
                                  </Button>
                                </TooltipTrigger>
                                <TooltipContent>Edit</TooltipContent>
                              </Tooltip>
                              <Tooltip>
                                <TooltipTrigger asChild>
                                  <Button
                                    variant="ghost"
                                    size="icon-sm"
                                    onClick={() => setDeleteTarget({ id: r.id, subject: r.subject })}
                                    className="text-destructive hover:bg-destructive-subtle hover:text-destructive"
                                    aria-label="Delete remark"
                                  >
                                    <Trash2 aria-hidden />
                                  </Button>
                                </TooltipTrigger>
                                <TooltipContent>Delete</TooltipContent>
                              </Tooltip>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            <TablePager
              page={safePage}
              setPage={setPage}
              pageSize={pageSize}
              setPageSize={setPageSize}
              totalRows={totalRows}
              totalPages={totalPages}
            />
          </div>
        ) : (
          /* Staff Summary View */
          <div className="overflow-hidden rounded-card border border-card-border bg-card shadow-[var(--card-shadow)]">
            {paginatedStaffSummary.length === 0 ? (
              <EmptyState
                icon={Users}
                title="No staff records found"
                description="No employee matches this search and filter combination."
                action={emptyAction}
                className="rounded-none border-0 bg-transparent py-16"
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left">
                  <thead className="border-b border-border bg-surface">
                    <tr>
                      <Th
                        className="min-w-[15rem]"
                        onSort={() => toggleSort('fullName')}
                        active={sortField === 'fullName'}
                        ascending={sortAsc}
                      >
                        Staff member
                      </Th>
                      <Th className="min-w-[9rem]">Department</Th>
                      <Th className="min-w-[9rem]">Designation</Th>
                      <Th
                        align="center"
                        className="min-w-[6.5rem]"
                        onSort={() => toggleSort('totalRemarks')}
                        active={sortField === 'totalRemarks'}
                        ascending={sortAsc}
                      >
                        Remarks
                      </Th>
                      <Th
                        align="center"
                        className="min-w-[7.5rem]"
                        onSort={() => toggleSort('averageScore')}
                        active={sortField === 'averageScore'}
                        ascending={sortAsc}
                      >
                        Avg. score
                      </Th>
                      <Th
                        className="min-w-[7.5rem]"
                        onSort={() => toggleSort('latestRemarkDate')}
                        active={sortField === 'latestRemarkDate'}
                        ascending={sortAsc}
                      >
                        Latest
                      </Th>
                      <Th align="right" className="min-w-[9rem]">Actions</Th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {paginatedStaffSummary.map((s) => (
                      <tr key={s.id} className="transition-colors hover:bg-accent/25">
                        <td className="px-4 py-3">
                          <StaffIdentity name={s.fullName} employeeId={s.employeeId} avatarUrl={s.avatarUrl} />
                        </td>
                        <td className="px-4 py-3 text-sm">{s.department}</td>
                        <td className="px-4 py-3 text-sm text-muted-foreground">{s.designation}</td>
                        <td className="px-4 py-3 text-center">
                          {s.totalRemarks > 0 ? (
                            <Badge variant="secondary" className="tabular-nums">
                              {s.totalRemarks}
                            </Badge>
                          ) : (
                            <span className="text-sm text-muted-foreground">—</span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-center">
                          {s.totalRemarks > 0 ? (
                            <ScorePill score={s.averageScore} />
                          ) : (
                            <span className="text-sm text-muted-foreground">—</span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-sm whitespace-nowrap tabular-nums text-muted-foreground">
                          {s.latestRemarkDate ? formatDate(s.latestRemarkDate) : '—'}
                        </td>
                        <td className="px-4 py-3 text-right">
                          <div className="flex items-center justify-end gap-1.5">
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => setViewStaff(s)}
                              disabled={s.totalRemarks === 0}
                            >
                              <Eye aria-hidden />
                              View
                            </Button>
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <Button
                                  variant="ghost"
                                  size="icon-sm"
                                  onClick={() => handleOpenAdd(s.id)}
                                  aria-label={`Add a remark for ${s.fullName}`}
                                >
                                  <Plus aria-hidden />
                                </Button>
                              </TooltipTrigger>
                              <TooltipContent>Add remark</TooltipContent>
                            </Tooltip>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <TablePager
              page={safePage}
              setPage={setPage}
              pageSize={pageSize}
              setPageSize={setPageSize}
              totalRows={totalRows}
              totalPages={totalPages}
            />
          </div>
        )}

        {/* Filter Dialog */}
        <Dialog open={filterOpen} onOpenChange={setFilterOpen}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader icon={Filter}>
              <DialogTitle>
                Filter staff remarks
              </DialogTitle>
              <DialogDescription>
                Narrow the list by type, category, employee grouping or date range.
              </DialogDescription>
            </DialogHeader>

            <div className="space-y-4 py-1">
              <div className="space-y-1.5">
                <Label>Remark type</Label>
                <Select value={typeFilter} onValueChange={setTypeFilter}>
                  <SelectTrigger className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All types</SelectItem>
                    {(Object.keys(REMARK_TYPES) as RemarkTypeKey[]).map((key) => (
                      <SelectItem key={key} value={key}>
                        {REMARK_TYPES[key].label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1.5">
                <Label>Category</Label>
                <Select value={categoryFilter} onValueChange={setCategoryFilter}>
                  <SelectTrigger className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All categories</SelectItem>
                    {uniqueCategories.map((cat: any) => {
                      const catName = typeof cat === 'string' ? cat : cat.name;
                      const catId = typeof cat === 'string' ? cat : cat.id;
                      return (
                        <SelectItem key={catId || catName} value={catName}>
                          {catName}
                        </SelectItem>
                      );
                    })}
                  </SelectContent>
                </Select>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label>Department</Label>
                  <Select value={departmentFilter} onValueChange={setDepartmentFilter}>
                    <SelectTrigger className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">All departments</SelectItem>
                      {departments.map((d) => (
                        <SelectItem key={d} value={d}>
                          {d}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1.5">
                  <Label>Designation</Label>
                  <Select value={designationFilter} onValueChange={setDesignationFilter}>
                    <SelectTrigger className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">All designations</SelectItem>
                      {designations.map((d) => (
                        <SelectItem key={d} value={d}>
                          {d}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="filter-date-from">Event date from</Label>
                  <Input
                    id="filter-date-from"
                    type="date"
                    value={dateFrom}
                    onChange={(e) => setDateFrom(e.target.value)}
                  />
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="filter-date-to">Event date to</Label>
                  <Input
                    id="filter-date-to"
                    type="date"
                    value={dateTo}
                    onChange={(e) => setDateTo(e.target.value)}
                  />
                </div>
              </div>
            </div>

            <DialogFooter>
              <Button type="button" variant="ghost" onClick={clearAllFilters}>
                Clear all
              </Button>
              <Button type="button" onClick={() => setFilterOpen(false)}>
                Apply filters
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* 2-Step Add / Edit Staff Remark Dialog */}
        <Dialog open={addOpen} onOpenChange={setAddOpen}>
          <DialogContent className="sm:max-w-xl">
            <DialogHeader icon={Sparkles}>
              <DialogTitle>
                {editingRemarkId ? 'Edit staff remark' : 'Add staff remark'}
              </DialogTitle>
              <DialogDescription>
                Record the remark and its score, then attach a photo and tag anyone else involved.
              </DialogDescription>
            </DialogHeader>

            {/* Stepper — two segments of one rail, so "where am I" is a shape, not a colour. */}
            <ol className="grid grid-cols-2 gap-3">
              {[
                { n: 1 as const, label: 'Remark details' },
                { n: 2 as const, label: 'Photo & tagged staff' },
              ].map(({ n, label }) => {
                const state = step === n ? 'current' : step > n ? 'done' : 'upcoming';
                return (
                  <li key={n} className="space-y-1.5">
                    <span
                      className={cn(
                        'block h-1 rounded-full',
                        state === 'upcoming' ? 'bg-border' : 'bg-primary',
                      )}
                      aria-hidden
                    />
                    <span
                      className={cn(
                        'flex items-center gap-1.5 text-xs font-medium',
                        state === 'upcoming' ? 'text-muted-foreground' : 'text-foreground',
                      )}
                    >
                      <span
                        className={cn(
                          'flex size-4.5 items-center justify-center rounded-full text-[0.625rem] font-semibold',
                          state === 'upcoming'
                            ? 'bg-muted text-muted-foreground'
                            : 'bg-primary text-primary-foreground',
                        )}
                      >
                        {n}
                      </span>
                      {label}
                    </span>
                  </li>
                );
              })}
            </ol>

            {formError && (
              <p
                role="alert"
                className="rounded-md border border-destructive/25 bg-destructive-subtle px-3 py-2 text-sm text-destructive"
              >
                {formError}
              </p>
            )}

            {/* STEP 1: Remark details */}
            {step === 1 && (
              <form onSubmit={handleNextStep} className="space-y-4">
                <div className="space-y-1.5">
                  <Label>Primary staff member *</Label>
                  <Select
                    value={targetStaffId}
                    onValueChange={(val) => {
                      setTargetStaffId(val);
                      setFormError(null);
                    }}
                  >
                    <SelectTrigger className="w-full">
                      <SelectValue placeholder="Choose staff member" />
                    </SelectTrigger>
                    <SelectContent className="max-h-64">
                      {staffOptions.map((s) => (
                        <SelectItem key={s.id} value={s.id}>
                          {s.fullName} — {s.department} · {s.employeeId}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <div className="flex h-5 items-center">
                      <Label>Remark type *</Label>
                    </div>
                    <Select value={remarkType} onValueChange={setRemarkType}>
                      <SelectTrigger className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {(Object.keys(REMARK_TYPES) as RemarkTypeKey[]).map((key) => (
                          <SelectItem key={key} value={key}>
                            {REMARK_TYPES[key].label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex h-5 items-center justify-between gap-2">
                      <Label>Category *</Label>
                      <div className="flex items-center gap-2 text-xs">
                        <button
                          type="button"
                          onClick={() => {
                            setQuickCategoryName('');
                            setQuickCategoryError(null);
                            setIsQuickCategoryOpen(true);
                          }}
                          className="font-medium text-primary-strong underline-offset-4 hover:underline"
                        >
                          + New
                        </button>
                        <span className="text-border" aria-hidden>
                          |
                        </span>
                        <a
                          href="/settings/staff-remark"
                          target="_blank"
                          rel="noreferrer"
                          className="text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
                        >
                          Manage
                        </a>
                      </div>
                    </div>
                    <Select value={category} onValueChange={setCategory}>
                      <SelectTrigger className="w-full">
                        <SelectValue placeholder="Select category" />
                      </SelectTrigger>
                      <SelectContent>
                        {uniqueCategories.map((cat: any) => {
                          const catName = typeof cat === 'string' ? cat : cat.name;
                          const catId = typeof cat === 'string' ? cat : cat.id;
                          return (
                            <SelectItem key={catId || catName} value={catName}>
                              {catName}
                            </SelectItem>
                          );
                        })}
                      </SelectContent>
                    </Select>
                  </div>
                </div>

                {/* Score — five buttons, because a score out of five is a thing you point at. */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <Label>Score *</Label>
                    <span className="text-xs text-muted-foreground">
                      {['Poor', 'Needs improvement', 'Average', 'Good', 'Excellent'][score - 1] ?? ''}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {[1, 2, 3, 4, 5].map((value) => (
                      <button
                        key={value}
                        type="button"
                        onClick={() => setScore(value)}
                        aria-label={`${value} out of 5`}
                        aria-pressed={score === value}
                        className="rounded-sm p-0.5 transition-transform hover:scale-110 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                      >
                        <Star
                          aria-hidden
                          className={cn(
                            'size-6',
                            value <= score ? 'fill-warning text-warning' : 'fill-transparent text-border',
                          )}
                        />
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <div className="flex h-5 items-center">
                      <Label htmlFor="remark-date">Event date *</Label>
                    </div>
                    <Input
                      id="remark-date"
                      type="date"
                      value={eventDate}
                      onChange={(e) => setEventDate(e.target.value)}
                      required
                    />
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex h-5 items-center justify-between">
                      <Label htmlFor="remark-subject">Subject *</Label>
                      <span className="text-xs tabular-nums text-muted-foreground">{subject.length}/40</span>
                    </div>
                    <Input
                      id="remark-subject"
                      placeholder="e.g. Excellent exam management"
                      maxLength={40}
                      value={subject}
                      onChange={(e) => setSubject(e.target.value)}
                      required
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <Label htmlFor="remark-description">Description</Label>
                    <span className="text-xs tabular-nums text-muted-foreground">{description.length}/1000</span>
                  </div>
                  <Textarea
                    id="remark-description"
                    placeholder="Detailed observations, comments or notes…"
                    maxLength={1000}
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    className="min-h-24"
                  />
                </div>

                <DialogFooter>
                  <Button type="button" variant="outline" onClick={() => setAddOpen(false)}>
                    Cancel
                  </Button>
                  <Button type="submit">
                    Next: photo &amp; tags
                    <ArrowRight aria-hidden />
                  </Button>
                </DialogFooter>
              </form>
            )}

            {/* STEP 2: Photo & tagged staff */}
            {step === 2 && (
              <div className="space-y-5">
                <div className="space-y-2">
                  <Label>Photo / attachment</Label>

                  {imageUrl ? (
                    <div className="flex items-center gap-3 rounded-md border border-border bg-surface/60 p-2.5">
                      <div className="size-16 shrink-0 overflow-hidden rounded-md border border-border">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={imageUrl} alt="" className="size-full object-cover" />
                      </div>
                      <div className="flex-1 space-y-1.5">
                        <p className="text-sm font-medium">Image attached</p>
                        <div className="flex items-center gap-2">
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => setPreviewImage({ url: imageUrl, title: 'Attachment preview' })}
                          >
                            <Eye aria-hidden />
                            Preview
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={() => setImageUrl(null)}
                            className="text-destructive hover:bg-destructive-subtle hover:text-destructive"
                          >
                            <X aria-hidden />
                            Remove
                          </Button>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <label className="flex h-28 cursor-pointer flex-col items-center justify-center gap-1 rounded-md border border-dashed border-input bg-surface/40 text-center transition-colors hover:border-primary hover:bg-accent/25">
                      <Upload className="size-5 text-muted-foreground" aria-hidden />
                      <span className="text-sm font-medium">Click to upload a photo</span>
                      <span className="text-xs text-muted-foreground">PNG, JPG or WEBP · up to 5MB</span>
                      <input type="file" accept="image/*" onChange={handleFileUpload} className="hidden" />
                    </label>
                  )}
                </div>

                <div className="space-y-2 border-t border-border pt-4">
                  <div className="flex items-center justify-between">
                    <Label>Tag additional staff</Label>
                    <span className="text-xs tabular-nums text-muted-foreground">
                      {taggedStaffIds.length} tagged
                    </span>
                  </div>

                  {taggedStaffIds.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 rounded-md border border-border bg-surface/60 p-2">
                      {taggedStaffIds.map((tid) => {
                        const st = staffOptions.find((s) => s.id === tid);
                        if (!st) return null;
                        return (
                          <span
                            key={tid}
                            className="inline-flex items-center gap-1.5 rounded-md border border-border bg-card py-1 pr-1 pl-1.5 text-xs font-medium"
                          >
                            <Avatar className="size-4">
                              <AvatarFallback className="text-[0.5rem]">{initials(st.fullName)}</AvatarFallback>
                            </Avatar>
                            {st.fullName}
                            <button
                              type="button"
                              onClick={() => setTaggedStaffIds((prev) => prev.filter((id) => id !== tid))}
                              aria-label={`Remove ${st.fullName}`}
                              className="rounded-sm p-0.5 text-muted-foreground transition-colors hover:bg-destructive-subtle hover:text-destructive"
                            >
                              <X className="size-3" aria-hidden />
                            </button>
                          </span>
                        );
                      })}
                    </div>
                  )}

                  <Input
                    placeholder="Search a staff name to tag…"
                    value={tagSearchTerm}
                    onChange={(e) => setTagSearchTerm(e.target.value)}
                    aria-label="Search staff to tag"
                  />
                  <div className="max-h-40 divide-y divide-border overflow-y-auto rounded-md border border-border">
                    {filteredTagOptions.slice(0, 10).map((st) => (
                      <button
                        key={st.id}
                        type="button"
                        onClick={() => {
                          setTaggedStaffIds((prev) => [...prev, st.id]);
                          setTagSearchTerm('');
                        }}
                        className="flex w-full items-center justify-between gap-2 px-2.5 py-2 text-left transition-colors hover:bg-accent/40"
                      >
                        <span className="flex min-w-0 items-center gap-2">
                          <Avatar className="size-6">
                            {st.avatarUrl && <AvatarImage src={st.avatarUrl} alt="" />}
                            <AvatarFallback className="text-[0.625rem]">{initials(st.fullName)}</AvatarFallback>
                          </Avatar>
                          <span className="truncate text-sm font-medium">{st.fullName}</span>
                          <span className="font-mono text-xs text-muted-foreground">{st.employeeId}</span>
                        </span>
                        <UserPlus className="size-4 shrink-0 text-primary-strong" aria-hidden />
                      </button>
                    ))}
                    {filteredTagOptions.length === 0 && (
                      <p className="px-2.5 py-3 text-center text-xs text-muted-foreground">
                        No further staff available to tag.
                      </p>
                    )}
                  </div>
                </div>

                <DialogFooter>
                  <Button type="button" variant="outline" onClick={() => setStep(1)}>
                    <ArrowLeft aria-hidden />
                    Back
                  </Button>
                  <Button type="button" onClick={handleConfirmSubmit} disabled={isPending}>
                    {isPending && <Loader2 className="animate-spin" aria-hidden />}
                    {editingRemarkId ? 'Save changes' : 'Save remark'}
                  </Button>
                </DialogFooter>
              </div>
            )}
          </DialogContent>
        </Dialog>

        {/* Staff Remark History Dialog */}
        <Dialog open={!!viewStaff} onOpenChange={(open) => !open && setViewStaff(null)}>
          <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-3xl">
            <DialogHeader>
              <DialogTitle>Remark history</DialogTitle>
              <DialogDescription>
                Every remark logged against this employee, newest first.
              </DialogDescription>
            </DialogHeader>

            {viewStaff && (
              <div className="space-y-5">
                {/* Profile header */}
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-surface/60 p-3.5">
                  <div className="flex min-w-0 items-center gap-3">
                    <Avatar className="size-12 border border-border">
                      {viewStaff.avatarUrl && <AvatarImage src={viewStaff.avatarUrl} alt="" />}
                      <AvatarFallback className="text-sm font-semibold">
                        {initials(viewStaff.fullName)}
                      </AvatarFallback>
                    </Avatar>
                    <div className="min-w-0">
                      <p className="truncate text-base font-semibold">{viewStaff.fullName}</p>
                      <p className="truncate text-sm text-muted-foreground">
                        <span className="font-mono">{viewStaff.employeeId}</span> · {viewStaff.department} ·{' '}
                        {viewStaff.designation}
                      </p>
                    </div>
                  </div>

                  <Button size="sm" onClick={() => handleOpenAdd(viewStaff.id)}>
                    <Plus aria-hidden />
                    Add remark
                  </Button>
                </div>

                {/* Summary tiles */}
                <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  {[
                    { label: 'Total remarks', value: String(viewStaff.totalRemarks) },
                    { label: 'Average score', value: `${viewStaff.averageScore} / 5` },
                    { label: 'Highest score', value: `${viewStaff.highestScore} / 5` },
                    {
                      label: 'Latest remark',
                      value: viewStaff.latestRemarkDate ? formatDate(viewStaff.latestRemarkDate) : '—',
                    },
                  ].map((tile) => (
                    <div key={tile.label} className="rounded-md border border-border bg-card px-3 py-2.5">
                      <dt className="eyebrow truncate">{tile.label}</dt>
                      <dd className="mt-1 text-lg font-semibold tabular-nums">{tile.value}</dd>
                    </div>
                  ))}
                </dl>

                {/* History */}
                {viewStaff.remarks.length > 0 ? (
                  <ul className="space-y-3">
                    {viewStaff.remarks.map((r) => (
                      <li key={r.id} className="rounded-card border border-card-border bg-card shadow-[var(--card-shadow)] p-3.5">
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <RemarkTypeBadge type={r.remark_type} />
                            <Badge variant="outline">{r.category || 'General'}</Badge>
                            <StarScore score={r.score || 5} />
                          </div>

                          <div className="flex items-center gap-1">
                            <span className="mr-1 inline-flex items-center gap-1 text-xs tabular-nums text-muted-foreground">
                              <CalendarDays className="size-3.5" aria-hidden />
                              {formatDate(r.event_date)}
                            </span>
                            <Button
                              variant="ghost"
                              size="icon-sm"
                              onClick={() => handleOpenEditRemark(r)}
                              aria-label="Edit remark"
                            >
                              <Pencil aria-hidden />
                            </Button>
                            <Button
                              variant="ghost"
                              size="icon-sm"
                              onClick={() => setDeleteTarget({ id: r.id, subject: r.subject })}
                              className="text-destructive hover:bg-destructive-subtle hover:text-destructive"
                              aria-label="Delete remark"
                            >
                              <Trash2 aria-hidden />
                            </Button>
                          </div>
                        </div>

                        <p className="mt-2 text-sm font-medium">{r.subject}</p>
                        {r.description && (
                          <p className="mt-1 text-sm whitespace-pre-wrap text-muted-foreground">{r.description}</p>
                        )}

                        {r.image_url && (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="mt-2.5"
                            onClick={() => setPreviewImage({ url: r.image_url, title: r.subject })}
                          >
                            <ImageIcon aria-hidden />
                            View attachment
                          </Button>
                        )}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <EmptyState
                    icon={MessageSquare}
                    title="No remarks yet"
                    description="Nothing has been recorded against this employee."
                  />
                )}
              </div>
            )}
          </DialogContent>
        </Dialog>

        {/* Attachment preview */}
        <Dialog open={!!previewImage} onOpenChange={(open) => !open && setPreviewImage(null)}>
          <DialogContent className="sm:max-w-2xl">
            <DialogHeader>
              <DialogTitle className="text-base">{previewImage?.title}</DialogTitle>
            </DialogHeader>
            {previewImage && (
              <div className="flex max-h-[70vh] items-center justify-center overflow-hidden rounded-md border border-border bg-surface p-2">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={previewImage.url}
                  alt={previewImage.title}
                  className="max-h-[64vh] rounded-sm object-contain"
                />
              </div>
            )}
          </DialogContent>
        </Dialog>

        {/* Quick Add Category */}
        <Dialog open={isQuickCategoryOpen} onOpenChange={setIsQuickCategoryOpen}>
          <DialogContent className="sm:max-w-sm">
            <DialogHeader icon={Plus}>
              <DialogTitle>
                New remark category
              </DialogTitle>
              <DialogDescription>
                It is added to the school’s categories and selected on this remark straight away.
              </DialogDescription>
            </DialogHeader>

            <div className="space-y-3">
              {quickCategoryError && (
                <p
                  role="alert"
                  className="rounded-md border border-destructive/25 bg-destructive-subtle px-3 py-2 text-sm text-destructive"
                >
                  {quickCategoryError}
                </p>
              )}
              <div className="space-y-1.5">
                <Label htmlFor="quick-cat-name">Category name *</Label>
                <Input
                  id="quick-cat-name"
                  placeholder="e.g. Conduct, Leadership, Punctuality"
                  value={quickCategoryName}
                  onChange={(e) => {
                    setQuickCategoryName(e.target.value);
                    if (quickCategoryError) setQuickCategoryError(null);
                  }}
                  maxLength={100}
                  autoFocus
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleCreateQuickCategory();
                    }
                  }}
                />
              </div>
            </div>

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setIsQuickCategoryOpen(false)}
                disabled={isPending}
              >
                Cancel
              </Button>
              <Button
                type="button"
                onClick={handleCreateQuickCategory}
                disabled={isPending || !quickCategoryName.trim()}
              >
                {isPending && <Loader2 className="animate-spin" aria-hidden />}
                Save category
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        <ConfirmDialog
          open={!!deleteTarget}
          onOpenChange={(open) => !open && setDeleteTarget(null)}
          title="Delete this remark?"
          description={
            <>
              <span className="font-medium text-foreground">{deleteTarget?.subject}</span> will be removed
              along with its attachment and tagged staff. This cannot be undone.
            </>
          }
          confirmLabel="Delete remark"
          destructive
          onConfirm={async () => {
            if (!deleteTarget) return;
            await handleDeleteRemarkItem(deleteTarget.id);
            setDeleteTarget(null);
          }}
        />
      </div>
    </TooltipProvider>
  );
}
