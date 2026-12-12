import { z } from "zod";
import { PAGE_SIZES } from "@/features/templates/schema";

/**
 * The library design form.
 *
 * `html` is bounded at the same ceiling the school-side designer saves under —
 * a design is a design wherever it was written, and a library entry that could
 * not be saved back by the school that copied it would be a trap.
 */
const KINDS = [
  "admission",
  "letter",
  "receipt",
  "fee_paid_certificate",
  "fee_due_certificate",
  "fee_challan",
  "transfer_certificate",
  "id_card",
  "report_card",
  "staff_letter",
  "staff_id_card",
  "admission_receipt",
] as const;

export const libraryTemplateSchema = z.object({
  id: z.uuid().optional(),
  kind: z.enum(KINDS),
  name: z.string().trim().min(2, "Give the design a name").max(80),
  description: z.string().trim().max(200, "Keep it to one line").default(""),
  page_size: z.enum(PAGE_SIZES).default("A4"),
  html: z
    .string()
    .max(400_000, "That design is too large to store")
    .default(""),
  is_active: z.boolean().default(true),
  sort_order: z.coerce.number<number>().int().min(0).max(9999).default(0),
});

export type LibraryTemplateInput = z.input<typeof libraryTemplateSchema>;

export const deleteLibraryTemplateSchema = z.object({ id: z.uuid() });
