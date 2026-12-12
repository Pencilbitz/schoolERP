import 'server-only';

import { revalidatePath } from 'next/cache';
import type { z } from 'zod';

import {
  describeError,
  fail,
  failed,
  refusal,
  invalid,
  isRedirectError,
  ok,
  type ActionResult,
} from '@/lib/actions/result';
import { getAcademicYear } from '@/lib/academic-year';
import { requirePage } from '@/lib/auth/session';
import type { PageKey } from '@/lib/auth/permissions';
import { createClient } from '@/lib/supabase/server';
import type { Database } from '@/types/database';

type TableName = keyof Database['public']['Tables'];

interface PostgresError {
  code?: string;
  message?: string;
}

/**
 * A structural view of the query builder for the handful of operations this
 * factory performs.
 *
 * The table name is only known at runtime here, so Supabase's per-table
 * generics collapse to a union it cannot resolve. Narrowing to this interface
 * keeps the widening contained to one file instead of leaking `any` into every
 * caller — the payload itself is already validated by the Zod schema.
 */
interface DynamicTableClient {
  from(table: string): {
    insert(values: Record<string, unknown>): {
      select(columns: string): {
        single(): PromiseLike<{ data: { id: string } | null; error: PostgresError | null }>;
      };
    };
    update(values: Record<string, unknown>): {
      eq(column: string, value: string): PromiseLike<{ error: PostgresError | null }>;
    };
    delete(): {
      eq(column: string, value: string): PromiseLike<{ error: PostgresError | null }>;
    };
  };
}

interface CrudConfig<TSchema extends z.ZodType> {
  table: TableName;
  page: PageKey;
  schema: TSchema;
  /** Paths to revalidate after a successful write. */
  revalidate: string[];
  /** Human name used in error messages, e.g. "class". */
  label: string;
  /**
   * Retire rows instead of deleting them.
   *
   * Set on any table carrying `archived_at`/`archived_by` — every fee master
   * does since 0126, where a delete is refused by the database because
   * receipts point at these rows. `remove` still exists on the returned object
   * for the tables that have no such constraint; on an archivable table it
   * would only produce the trigger's refusal, so callers there use `archive`.
   */
  archivable?: boolean;
  /**
   * Stamp `academic_session_id` from the selected year on create.
   *
   * Set on a table whose rows are SETUP for one year — transport routes and
   * services since 0551. Stamped on create only: a row is made in the year the
   * person was looking at, and nothing afterwards moves it to another one. An
   * update that could change the year would be a silent way to take a route out
   * of the year a school is teaching, and there is no screen that means to.
   *
   * Null when no year is selected, which is the same value 0551 backfilled onto
   * a school that has no academic session — the rows `inTransportYear` reaches
   * through its `is null` branch.
   */
  yearScoped?: boolean;
}

/**
 * The year a year-scoped row is filed under when it is created.
 *
 * Normally the shell's selected year, which already falls back to the active
 * one and then to the newest, so it is null only for a school with no academic
 * session at all. But the year list comes off `my_page_session()`, scoped by
 * the caller's ACTIVE school — and a request made before that context has
 * settled (a fresh sign-in, a school switch) carries an empty list. `selected`
 * is then null for a school that plainly has years, and the row is written
 * unfiled.
 *
 * Unfiled is not a harmless default. `inTransportYear` reaches null rows only
 * through its `is null` branch, which a school WITH a year never takes, so the
 * row becomes invisible to every year-scoped screen while remaining perfectly
 * real everywhere else. That is how a transport route came to be offered in the
 * assign picker and absent from the pricing grid, leaving its riders' fares
 * uncollectable with no screen able to say why.
 *
 * So a null is asked a second question, against the school id the session is
 * certain of. `academic_sessions` is read through RLS here and its select
 * policy wants `academics` view, which a transport-only clerk may not hold — so
 * this narrows the window rather than closing it, and null still writes null,
 * exactly as before, for a school that genuinely has no year.
 */
async function resolveCreateYear(schoolId: string): Promise<string | null> {
  const selected = (await getAcademicYear()).selected?.id ?? null;
  if (selected) return selected;

  const supabase = await createClient();
  const { data } = await supabase
    .from('academic_sessions')
    .select('id')
    .eq('school_id', schoolId)
    .eq('is_active', true)
    .maybeSingle();

  return data?.id ?? null;
}

/**
 * Builds the three mutations that every master-data screen needs.
 *
 * Each generated action re-checks the caller's edit grant, stamps `school_id`
 * from the server session (never from the client payload) and returns the
 * standard `ActionResult`. RLS is still the real boundary — this is the layer
 * that produces good error messages and keeps tenant IDs out of form state.
 */
export function createCrudActions<TSchema extends z.ZodType>(config: CrudConfig<TSchema>) {
  const {
    table,
    page,
    schema,
    revalidate,
    label,
    archivable = false,
    yearScoped = false,
  } = config;

  function refresh() {
    for (const path of revalidate) revalidatePath(path);
  }

  async function create(input: unknown): Promise<ActionResult<{ id: string }>> {
    const parsed = schema.safeParse(input);
    if (!parsed.success) return invalid(parsed.error);

    try {
      const session = await requirePage(page, 'edit');
      const db = (await createClient()) as unknown as DynamicTableClient;

      // school_id is stamped from the session, never taken from the payload —
      // and the year, on a table that has one, from the shell rather than the
      // form, for exactly the same reason.
      const year = yearScoped ? await resolveCreateYear(session.schoolId) : undefined;

      const { data, error } = await db
        .from(table)
        .insert({
          ...(parsed.data as Record<string, unknown>),
          school_id: session.schoolId,
          ...(yearScoped ? { academic_session_id: year } : {}),
        })
        .select('id')
        .single();

      if (error) return refusal(error, duplicateMessage(error, label), { page, table });
      if (!data) return fail(`The ${label} could not be created.`);
      return ok({ id: data.id });
    } catch (error) {
      // A denial from requirePage is a redirect, not a message. Let it out.
      if (isRedirectError(error)) throw error;

      return failed(error, { page, table });
    } finally {
      refresh();
    }
  }

  async function update(id: string, input: unknown): Promise<ActionResult<null>> {
    const parsed = schema.safeParse(input);
    if (!parsed.success) return invalid(parsed.error);

    try {
      await requirePage(page, 'edit');
      const db = (await createClient()) as unknown as DynamicTableClient;

      const { error } = await db
        .from(table)
        .update(parsed.data as Record<string, unknown>)
        .eq('id', id);

      if (error) return refusal(error, duplicateMessage(error, label), { page, table });
      return ok(null);
    } catch (error) {
      // A denial from requirePage is a redirect, not a message. Let it out.
      if (isRedirectError(error)) throw error;

      return failed(error, { page, table });
    } finally {
      refresh();
    }
  }

  async function remove(id: string): Promise<ActionResult<null>> {
    try {
      await requirePage(page, 'edit');
      const db = (await createClient()) as unknown as DynamicTableClient;

      const { error } = await db.from(table).delete().eq('id', id);
      if (error) {
        return refusal(
          error,
          error.code === '23503'
            ? `This ${label} is still in use and cannot be deleted.`
            : describeError(error),
          { page, table },
        );
      }
      return ok(null);
    } catch (error) {
      // A denial from requirePage is a redirect, not a message. Let it out.
      if (isRedirectError(error)) throw error;

      return failed(error, { page, table });
    } finally {
      refresh();
    }
  }

  /**
   * Retire a row, keeping it.
   *
   * `archived_by` is stamped from the session for the same reason `school_id`
   * is on create: it is the half of the record that says who decided, and a
   * client that could supply it could name somebody else.
   */
  async function archive(id: string): Promise<ActionResult<null>> {
    return setArchived(id, true);
  }

  /** Put a retired row back. The reverse of `archive`, and nothing more. */
  async function restore(id: string): Promise<ActionResult<null>> {
    return setArchived(id, false);
  }

  async function setArchived(id: string, on: boolean): Promise<ActionResult<null>> {
    if (!archivable) {
      return fail(`A ${label} cannot be archived.`);
    }

    try {
      const session = await requirePage(page, 'edit');
      const db = (await createClient()) as unknown as DynamicTableClient;

      const { error } = await db
        .from(table)
        .update(
          on
            ? { archived_at: new Date().toISOString(), archived_by: session.userId }
            : { archived_at: null, archived_by: null },
        )
        .eq('id', id);

      if (error) return refusal(error, describeError(error), { page, table });
      return ok(null);
    } catch (error) {
      // A denial from requirePage is a redirect, not a message. Let it out.
      if (isRedirectError(error)) throw error;

      return failed(error, { page, table });
    } finally {
      refresh();
    }
  }

  return { create, update, remove, archive, restore };
}

function duplicateMessage(error: PostgresError, label: string): string {
  if (error.code === '23505') return `That ${label} already exists.`;
  return describeError(error);
}
