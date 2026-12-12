'use client';

import { useState, useMemo, useEffect } from 'react';
import {
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronUp,
  Filter,
  Loader2,
  RotateCcw,
  Search,
  SlidersHorizontal,
  X,
  UserSearch,
} from '@/components/icon-set';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { customFieldColumns } from '@/features/students/reports/custom-columns';
import { cn } from '@/lib/utils';
import type { CustomFieldForForm } from '@/types/database';
import { ReportExportBar } from '@/components/shared/report-export-bar';
import { PreviousPageLink } from '@/components/layout/previous-page-link';

export interface FieldDefinition {
  id: string;
  label: string;
  category: string;
}

export const CUSTOM_REPORT_FIELD_CATEGORIES = [
  {
    key: 'student',
    title: 'Student Details',
    fields: [
      { id: 'first_name', label: 'First Name' },
      { id: 'last_name', label: 'Last Name' },
      { id: 'admission_no', label: 'Admission No' },
      { id: 'class_section', label: 'Class & Section' },
      { id: 'gender', label: 'Gender' },
      { id: 'dob', label: 'Date of Birth' },
      { id: 'date_of_admission', label: 'Date of Admission' },
      { id: 'blood_group', label: 'Blood Group' },
      { id: 'religion', label: 'Religion' },
      { id: 'email', label: 'Email' },
      { id: 'phone', label: 'Primary Contact No' },
      { id: 'status', label: 'Status' },
    ],
  },
  {
    key: 'father',
    title: "Parent's Details — Father's Details",
    fields: [
      { id: 'father_name', label: 'Father Name' },
      { id: 'father_phone', label: 'Primary Contact No' },
      { id: 'father_phone_alt', label: 'Secondary Contact No' },
      { id: 'father_email', label: 'Email' },
      { id: 'father_dob', label: 'Date of Birth' },
      { id: 'father_education', label: 'Education' },
      { id: 'father_occupation', label: 'Occupation' },
      { id: 'father_organization', label: 'Organization' },
      { id: 'father_designation', label: 'Designation' },
      { id: 'father_income', label: 'Annual Income' },
      { id: 'father_addr_line1', label: 'Address Line 1' },
      { id: 'father_addr_line2', label: 'Address Line 2' },
      { id: 'father_city', label: 'City' },
      { id: 'father_state', label: 'State' },
      { id: 'father_country', label: 'Country' },
      { id: 'father_pincode', label: 'Pincode' },
      { id: 'father_cert_name', label: 'Father Name As Per Certificate' },
      { id: 'father_national_id', label: 'National Id' },
    ],
  },
  {
    key: 'mother',
    title: "Parent's Details — Mother's Details",
    fields: [
      { id: 'mother_name', label: 'Mother Name' },
      { id: 'mother_phone', label: 'Primary Contact No' },
      { id: 'mother_phone_alt', label: 'Secondary Contact No' },
      { id: 'mother_email', label: 'Email' },
      { id: 'mother_dob', label: 'Date of Birth' },
      { id: 'mother_education', label: 'Education' },
      { id: 'mother_occupation', label: 'Occupation' },
      { id: 'mother_organization', label: 'Organization' },
      { id: 'mother_designation', label: 'Designation' },
      { id: 'mother_income', label: 'Annual Income' },
      { id: 'mother_addr_line1', label: 'Address Line 1' },
      { id: 'mother_addr_line2', label: 'Address Line 2' },
      { id: 'mother_city', label: 'City' },
      { id: 'mother_state', label: 'State' },
      { id: 'mother_country', label: 'Country' },
      { id: 'mother_pincode', label: 'Pincode' },
      { id: 'mother_cert_name', label: 'Mother Name As Per Certificate' },
      { id: 'mother_national_id', label: 'National Id' },
    ],
  },
  {
    key: 'guardian',
    title: "Guardian's Details",
    subSections: [
      {
        label: "Local Guardian's Details",
        fields: [
          { id: 'local_guardian_name', label: 'Local Guardian Name' },
          { id: 'local_guardian_relation', label: 'Relation' },
          { id: 'local_guardian_phone', label: 'Primary Contact No.' },
          { id: 'local_guardian_phone_alt', label: 'Secondary Contact No.' },
          { id: 'local_guardian_email', label: 'Email' },
          { id: 'local_guardian_addr1', label: 'Address Line 1' },
          { id: 'local_guardian_addr2', label: 'Address Line 2' },
          { id: 'local_guardian_country', label: 'Country' },
          { id: 'local_guardian_state', label: 'State' },
          { id: 'local_guardian_city', label: 'City' },
          { id: 'local_guardian_pincode', label: 'Pincode' },
        ],
      },
      {
        label: "Legal Guardian's",
        fields: [
          { id: 'legal_guardian_name', label: 'Legal Guardian Name' },
          { id: 'legal_guardian_relation', label: 'Relation' },
          { id: 'legal_guardian_phone', label: 'Primary Contact No.' },
          { id: 'legal_guardian_phone_alt', label: 'Secondary Contact No.' },
          { id: 'legal_guardian_email', label: 'Email' },
          { id: 'legal_guardian_addr1', label: 'Address Line 1' },
          { id: 'legal_guardian_addr2', label: 'Address Line 2' },
          { id: 'legal_guardian_country', label: 'Country' },
          { id: 'legal_guardian_state', label: 'State' },
          { id: 'legal_guardian_city', label: 'City' },
          { id: 'legal_guardian_pincode', label: 'Pincode' },
        ],
      },
    ],
    fields: [], // flattened for backward compat
  },
  {
    key: 'record',
    title: 'Record',
    fields: [
      { id: 'roll_no', label: 'Roll Number' },
      { id: 'special_needs', label: 'With Special Needs' },
    ],
  },
  {
    key: 'fees',
    title: 'Fee Details',
    fields: [
      { id: 'fee_category', label: 'Fee Category Name' },
      { id: 'fee_total', label: 'Total Fee Amount' },
      { id: 'fee_paid', label: 'Total Paid Amount' },
      { id: 'fee_balance', label: 'Total Balance Due' },
    ],
  },
  {
    key: 'transport',
    title: 'Transport Details',
    fields: [
      { id: 'route_name', label: 'Route Name' },
      { id: 'pickup_point', label: 'Pickup Point' },
      { id: 'vehicle_no', label: 'Vehicle Number' },
    ],
  },
  {
    key: 'medical',
    title: 'Medical & Health Details',
    fields: [
      { id: 'height_cm', label: 'Height (cm)' },
      { id: 'weight_kg', label: 'Weight (kg)' },
      { id: 'vision_left', label: 'Vision Left' },
      { id: 'vision_right', label: 'Vision Right' },
      { id: 'hearing_left', label: 'Hearing Left' },
      { id: 'hearing_right', label: 'Hearing Right' },
      { id: 'dental', label: 'Dental Remarks' },
    ],
  },
];

/** One section of the column picker, shipped or built from the school's own fields. */
export interface FieldCategory {
  key: string;
  title: string;
  fields: { id: string; label: string }[];
  subSections?: { label: string; fields: { id: string; label: string }[] }[];
}

// Helper: get all field ids from a category (including sub-sections)
function getCatAllFieldIds(cat: FieldCategory): string[] {
  const direct = cat.fields.map((f) => f.id);
  const sub = cat.subSections
    ? cat.subSections.flatMap((s) => s.fields.map((f) => f.id))
    : [];
  return [...direct, ...sub];
}

const DEFAULT_SELECTED_FIELDS = [
  'admission_no',
  'first_name',
  'last_name',
  'class_section',
  'gender',
  'phone',
  'father_name',
];

interface StudentCustomReportViewProps {
  filterOptions: {
    academicSessions: { id: string; name: string }[];
    classes: string[];
    sections: string[];
  };
  /**
   * The questions this school added to the student record.
   *
   * Passed in rather than hard-coded, because until now the "Custom Fields"
   * section of this picker was five invented ids that no school had ever
   * defined — so the one part of the report that was supposed to be the
   * school's own was the one part that could never contain anything.
   */
  customFields: CustomFieldForForm[];
  /** Heads the printed sheet and the workbook. */
  schoolName?: string;
}

export function StudentCustomReportView({
  filterOptions,
  customFields,
  schoolName,
}: StudentCustomReportViewProps) {
  // Modal Popover State
  const [filterModalOpen, setFilterModalOpen] = useState<boolean>(false);

  // 1. PENDING FILTER STATES (Selections inside the popup modal)
  const [pendingSession, setPendingSession] = useState<string>('ALL');
  const [pendingClasses, setPendingClasses] = useState<string[]>([]);
  const [pendingSection, setPendingSection] = useState<string>('ALL');
  const [pendingStatus, setPendingStatus] = useState<string>('active');
  const [pendingGender, setPendingGender] = useState<string>('ALL');
  const [pendingSearch, setPendingSearch] = useState<string>('');
  const [pendingFieldIds, setPendingFieldIds] = useState<Set<string>>(
    new Set(DEFAULT_SELECTED_FIELDS)
  );

  // 2. APPLIED FILTER STATES (Submitted values controlling the report result)
  const [appliedSession, setAppliedSession] = useState<string>('ALL');
  const [appliedClasses, setAppliedClasses] = useState<string[]>([]);
  const [appliedSection, setAppliedSection] = useState<string>('ALL');
  const [appliedStatus, setAppliedStatus] = useState<string>('active');
  const [appliedGender, setAppliedGender] = useState<string>('ALL');
  const [appliedSearch, setAppliedSearch] = useState<string>('');
  const [appliedFieldIds, setAppliedFieldIds] = useState<Set<string>>(
    new Set(DEFAULT_SELECTED_FIELDS)
  );

  // Accordion Expand States
  const [expandedCategories, setExpandedCategories] = useState<Set<string>>(
    new Set(['student', 'father'])
  );

  /**
   * The shipped sections, plus one for the school's own questions.
   *
   * Last in the list and absent when there are none, so a school that has added
   * nothing sees exactly the picker it saw before. The ids carry the `custom:`
   * prefix the server resolves them by — see `custom-columns.ts`.
   */
  const fieldCategories = useMemo<FieldCategory[]>(() => {
    const shipped = CUSTOM_REPORT_FIELD_CATEGORIES as FieldCategory[];
    if (customFields.length === 0) return shipped;
    return [
      ...shipped,
      { key: 'custom_fields', title: 'Custom Fields', fields: customFieldColumns(customFields) },
    ];
  }, [customFields]);

  // Results & Loading States
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [generatedData, setGeneratedData] = useState<{
    columns: { key: string; label: string }[];
    rows: Record<string, string | number | null>[];
    total: number;
  } | null>(null);

  // Fetch API report data with given filter parameter set
  const fetchCustomReportData = async (filters: {
    session: string;
    classes: string[];
    section: string;
    status: string;
    gender: string;
    search: string;
    fieldIds: Set<string>;
  }) => {
    setLoading(true);
    setError(null);

    try {
      const classParam = filters.classes.length > 0 ? filters.classes.join(',') : 'ALL';
      const fieldsParam = Array.from(filters.fieldIds).join(',');

      const params = new URLSearchParams({
        class: classParam,
        section: filters.section,
        status: filters.status,
        gender: filters.gender,
        academicSessionId: filters.session,
        fields: fieldsParam,
        q: filters.search,
      });

      const res = await fetch(`/api/student/reports/student-custom-report?${params.toString()}`);
      const json = await res.json();

      if (!res.ok) {
        throw new Error(json.error || 'Failed to generate custom report');
      }

      setGeneratedData({
        columns: json.data?.columns || [],
        rows: json.data?.rows || [],
        total: json.data?.totalRecords || json.data?.rows?.length || 0,
      });
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'An unexpected error occurred');
    } finally {
      setLoading(false);
    }
  };

  // Initial load on page open
  useEffect(() => {
    fetchCustomReportData({
      session: 'ALL',
      classes: [],
      section: 'ALL',
      status: 'active',
      gender: 'ALL',
      search: '',
      fieldIds: new Set(DEFAULT_SELECTED_FIELDS),
    });
  }, []);

  // SUBMIT ACTION inside Custom Filters Popup
  const handleSubmitModal = () => {
    setAppliedSession(pendingSession);
    setAppliedClasses(pendingClasses);
    setAppliedSection(pendingSection);
    setAppliedStatus(pendingStatus);
    setAppliedGender(pendingGender);
    setAppliedSearch(pendingSearch);
    setAppliedFieldIds(new Set(pendingFieldIds));

    setFilterModalOpen(false);

    fetchCustomReportData({
      session: pendingSession,
      classes: pendingClasses,
      section: pendingSection,
      status: pendingStatus,
      gender: pendingGender,
      search: pendingSearch,
      fieldIds: new Set(pendingFieldIds),
    });
  };

  // CLEAR / RESET ACTION inside Popup
  const handleClearFilters = () => {
    setPendingSession('ALL');
    setPendingClasses([]);
    setPendingSection('ALL');
    setPendingStatus('active');
    setPendingGender('ALL');
    setPendingSearch('');
    setPendingFieldIds(new Set(DEFAULT_SELECTED_FIELDS));

    setAppliedSession('ALL');
    setAppliedClasses([]);
    setAppliedSection('ALL');
    setAppliedStatus('active');
    setAppliedGender('ALL');
    setAppliedSearch('');
    setAppliedFieldIds(new Set(DEFAULT_SELECTED_FIELDS));

    setFilterModalOpen(false);

    fetchCustomReportData({
      session: 'ALL',
      classes: [],
      section: 'ALL',
      status: 'active',
      gender: 'ALL',
      search: '',
      fieldIds: new Set(DEFAULT_SELECTED_FIELDS),
    });
  };

  // Remove a single applied filter chip
  const removeAppliedChip = (key: string) => {
    const nextClasses = key === 'class' ? [] : appliedClasses;
    const nextSection = key === 'section' ? 'ALL' : appliedSection;
    const nextSession = key === 'session' ? 'ALL' : appliedSession;
    const nextGender = key === 'gender' ? 'ALL' : appliedGender;
    const nextStatus = key === 'status' ? 'active' : appliedStatus;
    const nextSearch = key === 'search' ? '' : appliedSearch;

    if (key === 'class') {
      setPendingClasses([]);
      setAppliedClasses([]);
    }
    if (key === 'section') {
      setPendingSection('ALL');
      setAppliedSection('ALL');
    }
    if (key === 'session') {
      setPendingSession('ALL');
      setAppliedSession('ALL');
    }
    if (key === 'gender') {
      setPendingGender('ALL');
      setAppliedGender('ALL');
    }
    if (key === 'status') {
      setPendingStatus('active');
      setAppliedStatus('active');
    }
    if (key === 'search') {
      setPendingSearch('');
      setAppliedSearch('');
    }

    fetchCustomReportData({
      session: nextSession,
      classes: nextClasses,
      section: nextSection,
      status: nextStatus,
      gender: nextGender,
      search: nextSearch,
      fieldIds: appliedFieldIds,
    });
  };

  // Build active applied filter chips for display above table
  const activeChips = useMemo(() => {
    const chips: { key: string; label: string; displayValue: string }[] = [];

    if (appliedSearch) {
      chips.push({ key: 'search', label: 'Search', displayValue: `“${appliedSearch}”` });
    }
    if (appliedClasses.length > 0) {
      chips.push({
        key: 'class',
        label: 'Class',
        displayValue: appliedClasses.length === 1 ? appliedClasses[0] : `${appliedClasses.length} Classes`,
      });
    }
    if (appliedSection !== 'ALL') {
      chips.push({ key: 'section', label: 'Section', displayValue: appliedSection });
    }
    if (appliedSession !== 'ALL') {
      const sess = filterOptions.academicSessions.find((s) => s.id === appliedSession);
      chips.push({ key: 'session', label: 'Academic Year', displayValue: sess?.name ?? appliedSession });
    }
    if (appliedGender !== 'ALL') {
      chips.push({ key: 'gender', label: 'Gender', displayValue: appliedGender });
    }
    if (appliedStatus !== 'ALL' && appliedStatus !== 'active') {
      chips.push({
        key: 'status',
        label: 'Status',
        displayValue: appliedStatus === 'inactive' ? 'Inactive' : appliedStatus,
      });
    }

    return chips;
  }, [
    appliedSearch,
    appliedClasses,
    appliedSection,
    appliedSession,
    appliedGender,
    appliedStatus,
    filterOptions,
  ]);

  const hasAppliedFilters = activeChips.length > 0;

  // Toggle single field selection inside popup
  const togglePendingField = (id: string) => {
    setPendingFieldIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  // Toggle category section accordion inside popup
  const toggleCategory = (key: string) => {
    setExpandedCategories((prev) => {
      const next = new Set(prev);
      if (next.has(key)) {
        next.delete(key);
      } else {
        next.add(key);
      }
      return next;
    });
  };

  // Select/Deselect All fields in category
  const toggleCategoryAllFields = (categoryKey: string, fieldIds: string[]) => {
    const allSelected = fieldIds.every((id) => pendingFieldIds.has(id));
    setPendingFieldIds((prev) => {
      const next = new Set(prev);
      fieldIds.forEach((id) => {
        if (allSelected) {
          next.delete(id);
        } else {
          next.add(id);
        }
      });
      return next;
    });
  };

  return (
    <div className="space-y-6 w-full">
      {/* Action Row - Reference Image 3 style */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 dark:border-border/40 pb-4">
        {/* Left: Add Filter Button */}
        <div className="flex items-center gap-3">
          <PreviousPageLink
            fallbackHref="/students/reports"
            aria-label="Back to the previous page"
            className="flex size-9 items-center justify-center rounded-none bg-card border border-border/80 hover:bg-muted text-foreground transition-all shadow-xs"
          >
            <ArrowLeft className="size-4" />
          </PreviousPageLink>
          <Button
            type="button"
            onClick={() => setFilterModalOpen(true)}
            variant="outline"
            className="h-9 px-4 text-xs font-semibold border-slate-300 dark:border-border text-slate-700 dark:text-foreground hover:bg-slate-50 dark:hover:bg-muted gap-2 rounded-md shadow-none flex items-center"
          >
            <Filter className="size-3.5 text-slate-500" />
            <span>Add Filter</span>
            {hasAppliedFilters && (
              <span className="ml-1 px-1.5 py-0.5 text-[10px] bg-blue-100 text-blue-800 dark:bg-blue-900 dark:text-blue-200 rounded-full font-bold">
                {activeChips.length}
              </span>
            )}
          </Button>

          {/* PDF, Excel and Print, the same three every other report carries.
              What was here was one button labelled XLS that wrote a CSV — and
              wrote it by hand, quoting with `"` and nothing else, so a remark
              containing a quotation mark broke the row it was on and every row
              after it shifted a column. */}
          {generatedData && (
            <ReportExportBar
              pageKey="students"
              schoolName={schoolName}
              title="Custom student report"
              subtitle={`${generatedData.columns.length} column(s) · ${generatedData.total} record(s)`}
              columns={generatedData.columns}
              rows={generatedData.rows}
              filenameBase="student-custom-report"
            />
          )}
        </div>

        {/* Right: Search Box & Help Icons */}
        <div className="flex items-center gap-3">
          <div className="relative">
            <Search className="absolute left-2.5 top-2.5 size-4 text-slate-400" />
            <Input
              type="text"
              placeholder="Search"
              value={pendingSearch}
              onChange={(e) => {
                setPendingSearch(e.target.value);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  handleSubmitModal();
                }
              }}
              className="h-9 w-60 pl-9 text-xs border-slate-300 dark:border-border bg-white dark:bg-background rounded-md shadow-none focus-visible:ring-1 focus-visible:ring-blue-400"
            />
          </div>

          {/* Info Icon */}
          <button
            type="button"
            className="p-2 rounded-full border border-slate-200 dark:border-border text-slate-500 hover:text-slate-700 dark:hover:text-foreground hover:bg-slate-50 dark:hover:bg-muted transition-all"
            title="Help Info"
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="size-4">
              <circle cx="12" cy="12" r="10" />
              <line x1="12" y1="16" x2="12" y2="12" />
              <line x1="12" y1="8" x2="12.01" y2="8" />
            </svg>
          </button>

          {/* Column Toggle Icon */}
          <button
            type="button"
            onClick={() => setFilterModalOpen(true)}
            className="p-2 rounded-full border border-slate-200 dark:border-border text-slate-500 hover:text-slate-700 dark:hover:text-foreground hover:bg-slate-50 dark:hover:bg-muted transition-all"
            title="Column settings"
          >
            <SlidersHorizontal className="size-4" />
          </button>
        </div>
      </div>

      {/* Applied Filters Section Above Table */}
      {hasAppliedFilters && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-border/60 bg-muted/40 px-4 py-3">
          <span className="text-xs font-semibold text-foreground">Applied Filters:</span>
          {activeChips.map((chip) => (
            <Badge
              key={chip.key}
              variant="secondary"
              className="gap-1.5 bg-card hover:bg-accent border border-border/60 py-1 px-2.5 text-xs font-normal shadow-xs transition-colors"
            >
              <span className="text-muted-foreground">{chip.label}:</span>
              <strong className="font-semibold text-foreground">{chip.displayValue}</strong>
              <button
                type="button"
                onClick={() => removeAppliedChip(chip.key)}
                className="ml-1 rounded-full text-muted-foreground hover:bg-muted hover:text-foreground p-0.5 transition-colors"
                title={`Remove ${chip.label} filter`}
              >
                <X className="size-3" />
                <span className="sr-only">Remove {chip.label} filter</span>
              </button>
            </Badge>
          ))}
          <Button
            variant="ghost"
            size="sm"
            onClick={handleClearFilters}
            className="h-7 text-xs text-muted-foreground hover:text-destructive transition-colors ml-auto"
          >
            Clear All
          </Button>
        </div>
      )}

      {/* CUSTOM FILTERS MODAL POPUP */}
      <Dialog open={filterModalOpen} onOpenChange={setFilterModalOpen}>
        <DialogContent className="sm:max-w-3xl max-h-[85vh] flex flex-col p-0 gap-0 overflow-hidden bg-card rounded-2xl shadow-xl">
          {/* Modal Header */}
          <DialogHeader icon={Filter} className="shrink-0">
            <DialogTitle>Custom Filters</DialogTitle>
          </DialogHeader>

          {/* Modal Scrollable Filter Body */}
          <div className="flex-1 overflow-y-auto p-6 space-y-6">
            {/* Filter Inputs Grid */}
            <div className="space-y-4">
              <h3 className="text-xs font-bold text-muted-foreground uppercase tracking-wider">
                Student & Academic Filters
              </h3>

              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 2xl:grid-fill-3 gap-4">
                {/* Search Student Input */}
                <div className="space-y-1 sm:col-span-2 md:col-span-3">
                  <label className="text-xs font-medium text-muted-foreground">Search Student / Adm No</label>
                  <div className="relative">
                    <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                    <Input
                      type="search"
                      value={pendingSearch}
                      onChange={(e) => setPendingSearch(e.target.value)}
                      placeholder="Search name, admission no, parent…"
                      className="h-9 pl-9 text-xs"
                    />
                    {pendingSearch && (
                      <button
                        type="button"
                        onClick={() => setPendingSearch('')}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                      >
                        <X className="size-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                {/* Class Multi-Select Checkbox Dropdown */}
                <div className="space-y-1">
                  <label className="text-xs font-medium text-muted-foreground">Class (Multi-Select)</label>
                  <MultiSelectClassDropdown
                    classes={filterOptions.classes}
                    selectedClasses={pendingClasses}
                    onChange={setPendingClasses}
                  />
                </div>

                {/* Section Dropdown */}
                <div className="space-y-1">
                  <label className="text-xs font-medium text-muted-foreground">Section</label>
                  <Select value={pendingSection} onValueChange={setPendingSection}>
                    <SelectTrigger className="h-9 rounded-lg text-xs bg-background">
                      <SelectValue placeholder="Select Section" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="ALL">All Sections</SelectItem>
                      {filterOptions.sections.map((sec) => (
                        <SelectItem key={sec} value={sec}>
                          {sec}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                {/* Academic Year Dropdown */}
                <div className="space-y-1">
                  <label className="text-xs font-medium text-muted-foreground">Academic Year</label>
                  <Select value={pendingSession} onValueChange={setPendingSession}>
                    <SelectTrigger className="h-9 rounded-lg text-xs bg-background">
                      <SelectValue placeholder="Select Year" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="ALL">All Academic Years</SelectItem>
                      {filterOptions.academicSessions.map((s) => (
                        <SelectItem key={s.id} value={s.id}>
                          {s.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                {/* Gender Dropdown */}
                <div className="space-y-1">
                  <label className="text-xs font-medium text-muted-foreground">Gender</label>
                  <Select value={pendingGender} onValueChange={setPendingGender}>
                    <SelectTrigger className="h-9 rounded-lg text-xs bg-background">
                      <SelectValue placeholder="Select Gender" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="ALL">All Genders</SelectItem>
                      <SelectItem value="Male">Male</SelectItem>
                      <SelectItem value="Female">Female</SelectItem>
                      <SelectItem value="Other">Other</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                {/* Student Status Dropdown */}
                <div className="space-y-1">
                  <label className="text-xs font-medium text-muted-foreground">Student Status</label>
                  <Select value={pendingStatus} onValueChange={setPendingStatus}>
                    <SelectTrigger className="h-9 rounded-lg text-xs bg-background">
                      <SelectValue placeholder="Select Status" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="active">Active</SelectItem>
                      <SelectItem value="inactive">Inactive</SelectItem>
                      <SelectItem value="ALL">All Statuses</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>
            </div>

            {/* Field Categories — Reference Image 3 Style */}
            <div className="space-y-2 pt-2 border-t border-border/60">
              <div className="flex items-center justify-between pb-1">
                <h3 className="text-xs font-bold text-muted-foreground uppercase tracking-wider">
                  Report Column Fields
                  {pendingFieldIds.size > 0 && (
                    <span className="ml-2 text-primary-strong font-semibold">({pendingFieldIds.size} Selected)</span>
                  )}
                </h3>
              </div>

              {fieldCategories.map((cat) => {
                const isExpanded = expandedCategories.has(cat.key);
                const allFieldIds = getCatAllFieldIds(cat);
                const selectedInCat = allFieldIds.filter((id) => pendingFieldIds.has(id)).length;
                const subSections = cat.subSections;

                return (
                  <div
                    key={cat.key}
                    className={cn(
                      'border rounded-xl overflow-hidden transition-all',
                      isExpanded
                        ? 'border-blue-200 dark:border-blue-800 bg-blue-50/40 dark:bg-blue-950/20'
                        : 'border-border/60 bg-white dark:bg-card'
                    )}
                  >
                    {/* Accordion Header */}
                    <button
                      type="button"
                      onClick={() => toggleCategory(cat.key)}
                      className="w-full flex items-center justify-between px-5 py-3.5 select-none hover:bg-slate-50/80 dark:hover:bg-muted/30 transition-colors"
                    >
                      <div className="flex items-center gap-3">
                        {/* Circle indicator */}
                        <span className={cn(
                          'flex size-5 shrink-0 items-center justify-center rounded-full border-2 transition-all',
                          selectedInCat > 0
                            ? 'border-blue-500 bg-blue-500'
                            : 'border-slate-300 dark:border-border bg-white dark:bg-background'
                        )}>
                          {selectedInCat > 0 && (
                            <svg viewBox="0 0 12 10" fill="none" className="size-3">
                              <path d="M1.5 5L4.5 8L10.5 1.5" stroke="white" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                            </svg>
                          )}
                        </span>
                        <span className="text-sm font-semibold text-foreground">{cat.title}</span>
                        {selectedInCat > 0 && (
                          <span className="text-[0.65rem] font-semibold text-blue-600 dark:text-blue-400 bg-blue-100 dark:bg-blue-900/40 px-1.5 py-0.5 rounded-full">
                            {selectedInCat}
                          </span>
                        )}
                      </div>
                      {isExpanded
                        ? <ChevronUp className="size-4 text-muted-foreground" />
                        : <ChevronDown className="size-4 text-muted-foreground" />}
                    </button>

                    {/* Expanded Content */}
                    {isExpanded && (
                      <div className="border-t border-border/40 bg-white dark:bg-card">
                        {subSections ? (
                          /* Sub-section layout (e.g. Guardian's Details) */
                          <div className="divide-y divide-border/30">
                            {subSections.map((sub) => (
                              <div key={sub.label} className="px-5 py-4">
                                <p className="text-xs font-semibold text-blue-600 dark:text-blue-400 mb-3">{sub.label}</p>
                                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 2xl:grid-fill-5 gap-x-4 gap-y-3">
                                  {sub.fields.map((field) => {
                                    const isSelected = pendingFieldIds.has(field.id);
                                    return (
                                      <button
                                        key={field.id}
                                        type="button"
                                        onClick={() => togglePendingField(field.id)}
                                        className="flex items-center gap-2 text-left group"
                                      >
                                        <span className={cn(
                                          'flex size-4 shrink-0 items-center justify-center rounded-full border-2 transition-all',
                                          isSelected
                                            ? 'border-blue-500 bg-blue-500'
                                            : 'border-slate-300 dark:border-border bg-white dark:bg-background group-hover:border-blue-300'
                                        )}>
                                          {isSelected && (
                                            <span className="size-1.5 rounded-full bg-white" />
                                          )}
                                        </span>
                                        <span className={cn(
                                          'text-xs truncate transition-colors',
                                          isSelected
                                            ? 'text-blue-700 dark:text-blue-400 font-medium'
                                            : 'text-slate-600 dark:text-muted-foreground group-hover:text-foreground'
                                        )}>
                                          {field.label}
                                        </span>
                                      </button>
                                    );
                                  })}
                                </div>
                              </div>
                            ))}
                          </div>
                        ) : (
                          /* Standard flat field list */
                          <div className="px-5 py-4">
                            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 2xl:grid-fill-5 gap-x-4 gap-y-3">
                              {cat.fields.map((field) => {
                                const isSelected = pendingFieldIds.has(field.id);
                                return (
                                  <button
                                    key={field.id}
                                    type="button"
                                    onClick={() => togglePendingField(field.id)}
                                    className="flex items-center gap-2 text-left group"
                                  >
                                    <span className={cn(
                                      'flex size-4 shrink-0 items-center justify-center rounded-full border-2 transition-all',
                                      isSelected
                                        ? 'border-blue-500 bg-blue-500'
                                        : 'border-slate-300 dark:border-border bg-white dark:bg-background group-hover:border-blue-300'
                                    )}>
                                      {isSelected && (
                                        <span className="size-1.5 rounded-full bg-white" />
                                      )}
                                    </span>
                                    <span className={cn(
                                      'text-xs truncate transition-colors',
                                      isSelected
                                        ? 'text-blue-700 dark:text-blue-400 font-medium'
                                        : 'text-slate-600 dark:text-muted-foreground group-hover:text-foreground'
                                    )}>
                                      {field.label}
                                    </span>
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Modal Action Footer */}
          <div className="p-4 border-t border-border/60 bg-muted/20 flex items-center justify-between">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleClearFilters}
              className="h-9 gap-1.5 text-xs font-medium"
            >
              <RotateCcw className="size-3.5 text-muted-foreground" />
              Clear
            </Button>

            <Button
              type="button"
              size="sm"
              onClick={handleSubmitModal}
              disabled={loading}
              className="h-9 px-6 gap-2 text-xs font-semibold bg-primary text-primary-foreground shadow-sm"
            >
              {loading ? (
                <>
                  <Loader2 className="size-3.5 animate-spin" />
                  Submitting…
                </>
              ) : (
                <>
                  <Check className="size-3.5" />
                  Submit
                </>
              )}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Generated Report Results Section */}
      <div className="space-y-4">
        {loading && (
          <div className="flex flex-col items-center justify-center py-16 bg-card rounded-none border border-border/80 space-y-3">
            <Loader2 className="size-8 animate-spin text-primary-strong" />
            <p className="text-sm font-medium text-muted-foreground">Generating custom report metrics…</p>
          </div>
        )}

        {!loading && error && (
          <div className="p-4 rounded-xl bg-destructive/10 border border-destructive/20 text-destructive text-xs font-medium text-center">
            {error}
          </div>
        )}

        {!loading && !error && generatedData && (
          generatedData.rows.length === 0 ? (
            /* No Students Found Empty State */
            <div className="flex flex-col items-center justify-center py-16 px-4 bg-card rounded-none border border-dashed border-border text-center space-y-3">
              <div className="p-3 rounded-full bg-muted/60 text-muted-foreground">
                <UserSearch className="size-8" />
              </div>
              <h3 className="text-base font-bold text-foreground">No Students Found</h3>
              <p className="text-xs text-muted-foreground max-w-sm">
                No students match the selected filter criteria. Try adjusting your filter parameters inside Custom Filters.
              </p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleClearFilters}
                className="mt-2 text-xs font-medium"
              >
                Clear Filters
              </Button>
            </div>
          ) : (
            /* Student Custom Result Table */
            <div className="rounded-none border border-border/80 bg-card overflow-hidden shadow-xs space-y-3">
              <div className="p-4 border-b border-border/60 bg-muted/20 flex items-center justify-between">
                <span className="text-xs font-bold text-foreground uppercase tracking-wider">
                  Custom Student Report ({generatedData.total} Records)
                </span>
                <span className="text-xs text-muted-foreground">
                  Displaying {generatedData.columns.length} selected columns
                </span>
              </div>

              <div className="overflow-x-auto">
                <Table>
                  <TableHeader className="bg-muted/40">
                    <TableRow>
                      {generatedData.columns.map((col) => (
                        <TableHead key={col.key} className="font-bold text-foreground text-xs whitespace-nowrap">
                          {col.label}
                        </TableHead>
                      ))}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {generatedData.rows.map((row, idx) => (
                      <TableRow key={idx} className="hover:bg-accent/40 text-xs">
                        {generatedData.columns.map((col) => (
                          <TableCell key={col.key} className="text-muted-foreground whitespace-nowrap">
                            {row[col.key] !== null && row[col.key] !== undefined
                              ? String(row[col.key])
                              : '—'}
                          </TableCell>
                        ))}
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </div>
          )
        )}
      </div>
    </div>
  );
}

/**
 * Multi-Select Checkbox Dropdown for Class Selection
 * Styled to match the reference: blue filled checkbox, white checkmark, class name text, row hover
 */
function MultiSelectClassDropdown({
  classes,
  selectedClasses,
  onChange,
}: {
  classes: string[];
  selectedClasses: string[];
  onChange: (selected: string[]) => void;
}) {
  const [open, setOpen] = useState(false);

  const allSelected = classes.length > 0 && classes.every((c) => selectedClasses.includes(c));
  const someSelected = selectedClasses.length > 0 && !allSelected;

  const toggleAll = () => {
    if (allSelected) {
      onChange([]);
    } else {
      onChange([...classes]);
    }
  };

  const toggleClass = (c: string) => {
    if (selectedClasses.includes(c)) {
      onChange(selectedClasses.filter((item) => item !== c));
    } else {
      onChange([...selectedClasses, c]);
    }
  };

  const buttonText = useMemo(() => {
    if (selectedClasses.length === 0) return 'Select Class';
    if (selectedClasses.length === 1) return selectedClasses[0];
    return `${selectedClasses.length} Classes Selected`;
  }, [selectedClasses]);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className={cn(
            'h-9 w-full flex items-center justify-between px-3 text-xs border rounded-lg bg-background transition-all',
            'hover:bg-accent/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary',
            selectedClasses.length > 0
              ? 'border-blue-500/60 text-blue-700 dark:text-blue-400 font-medium'
              : 'border-input text-muted-foreground font-normal'
          )}
        >
          <span className="truncate">{buttonText}</span>
          <ChevronDown className={cn('size-3.5 shrink-0 transition-transform', open && 'rotate-180')} />
        </button>
      </PopoverTrigger>
      <PopoverContent
        className="p-0 bg-white dark:bg-card border border-border shadow-xl rounded-xl overflow-hidden"
        align="start"
        style={{ width: 'var(--radix-popover-trigger-width)', minWidth: '220px' }}
      >
        {/* Select All Row */}
        <div
          onClick={toggleAll}
          className={cn(
            'flex items-center gap-3 px-4 py-3 text-sm cursor-pointer select-none transition-colors border-b border-border/40',
            allSelected
              ? 'bg-blue-50 dark:bg-blue-950/30'
              : 'hover:bg-slate-50 dark:hover:bg-muted/40'
          )}
        >
          {/* Custom Blue Checkbox */}
          <span
            className={cn(
              'flex size-5 shrink-0 items-center justify-center rounded-sm border-2 transition-all',
              allSelected
                ? 'bg-blue-600 border-blue-600'
                : someSelected
                ? 'bg-blue-100 border-blue-400 dark:bg-blue-900/40'
                : 'border-slate-300 bg-white dark:bg-background dark:border-border'
            )}
          >
            {allSelected && (
              <svg viewBox="0 0 12 10" fill="none" className="size-3.5">
                <path d="M1.5 5L4.5 8L10.5 1.5" stroke="white" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            )}
            {someSelected && !allSelected && (
              <span className="block h-0.5 w-2.5 bg-blue-600 rounded-full" />
            )}
          </span>
          <span className={cn('font-semibold text-xs', allSelected ? 'text-blue-700 dark:text-blue-400' : 'text-foreground')}>
            Select All
          </span>
          {selectedClasses.length > 0 && (
            <span className="ml-auto text-[0.65rem] font-semibold text-blue-600 dark:text-blue-400 bg-blue-100 dark:bg-blue-900/40 px-1.5 py-0.5 rounded-full">
              {selectedClasses.length}/{classes.length}
            </span>
          )}
        </div>

        {/* Class List */}
        <div className="max-h-64 overflow-y-auto py-1">
          {classes.map((cls) => {
            const isChecked = selectedClasses.includes(cls);
            return (
              <div
                key={cls}
                onClick={() => toggleClass(cls)}
                className={cn(
                  'flex items-center gap-3 px-4 py-2.5 text-sm cursor-pointer select-none transition-colors',
                  isChecked
                    ? 'bg-blue-50 dark:bg-blue-950/30'
                    : 'hover:bg-slate-50 dark:hover:bg-muted/40'
                )}
              >
                {/* Custom Blue Checkbox */}
                <span
                  className={cn(
                    'flex size-5 shrink-0 items-center justify-center rounded-sm border-2 transition-all',
                    isChecked
                      ? 'bg-blue-600 border-blue-600'
                      : 'border-slate-300 bg-white dark:bg-background dark:border-border'
                  )}
                >
                  {isChecked && (
                    <svg viewBox="0 0 12 10" fill="none" className="size-3.5">
                      <path d="M1.5 5L4.5 8L10.5 1.5" stroke="white" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  )}
                </span>
                <span
                  className={cn(
                    'text-xs font-medium truncate',
                    isChecked ? 'text-blue-700 dark:text-blue-400' : 'text-foreground'
                  )}
                >
                  {cls}
                </span>
              </div>
            );
          })}
        </div>
      </PopoverContent>
    </Popover>
  );
}

