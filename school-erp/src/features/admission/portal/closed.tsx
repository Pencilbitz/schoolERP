import { DoorClosed } from '@/components/icon-set';

/**
 * What a stranger sees when the link does not resolve to an open form.
 *
 * One screen for every reason: the school does not exist, the portal is off,
 * the closing date has passed, the host carries no subdomain. Telling them
 * apart would let anyone with the link test whether a school exists and whether
 * it is currently taking admissions, and none of those answers helps the person
 * who is genuinely trying to apply.
 *
 * It ends with the one thing that does help: ask the school.
 */
export function PortalClosed() {
  return (
    <div className="mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center gap-4 px-6 text-center">
      <span className="flex size-14 items-center justify-center rounded-full bg-muted text-muted-foreground">
        <DoorClosed className="size-7" aria-hidden />
      </span>
      <h1 className="text-xl font-semibold">This admission form is not open</h1>
      <p className="text-sm text-muted-foreground">
        The link may have expired, or the school may not be accepting online applications at the
        moment. Please check with the school directly — they will be able to tell you how to apply.
      </p>
    </div>
  );
}
