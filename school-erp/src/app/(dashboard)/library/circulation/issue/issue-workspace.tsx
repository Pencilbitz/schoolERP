'use client';

import { CheckCircle2, Loader2, ScanLine, UserRound, XCircle } from '@/components/icon-set';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  findLibraryCopyByCode,
  findLibraryMemberByIdentifier,
  issueLibraryBook,
  type ScannedCopy,
  type ScannedMember,
} from '@/features/library/actions';
import { useTransition } from '@/hooks/use-transition';
import { toastResult } from '@/lib/forms';

export function IssueWorkspace() {
  const router = useRouter();
  const [member, setMember] = useState<ScannedMember | null>(null);
  const [memberInput, setMemberInput] = useState('');
  const [memberError, setMemberError] = useState<string | null>(null);
  const [copyInput, setCopyInput] = useState('');
  const [copy, setCopy] = useState<ScannedCopy | null>(null);
  const [copyError, setCopyError] = useState<string | null>(null);
  const [findingMember, startFindMember] = useTransition();
  const [findingCopy, startFindCopy] = useTransition();
  const [issuing, startIssue] = useTransition();
  const copyInputRef = useRef<HTMLInputElement>(null);

  function findMember() {
    setMemberError(null);
    startFindMember(async () => {
      const result = await findLibraryMemberByIdentifier(memberInput);
      if (!result.ok) {
        setMemberError(result.error);
        setMember(null);
        return;
      }
      setMember(result.data);
      setTimeout(() => copyInputRef.current?.focus(), 0);
    });
  }

  function findCopy() {
    setCopyError(null);
    startFindCopy(async () => {
      const result = await findLibraryCopyByCode(copyInput);
      if (!result.ok) {
        setCopyError(result.error);
        setCopy(null);
        return;
      }
      setCopy(result.data);
    });
  }

  function confirmIssue() {
    if (!member || !copy) return;
    startIssue(async () => {
      const result = await issueLibraryBook({ copy_id: copy.copy_id, member_id: member.member_id });
      toastResult(result, `"${copy.book_title}" issued to ${member.display_name}.`);
      if (result.ok) {
        setCopy(null);
        setCopyInput('');
        setCopyError(null);
        // Re-fetch the member so the current/max book count is fresh for the next scan.
        const refreshed = await findLibraryMemberByIdentifier(memberInput);
        if (refreshed.ok) setMember(refreshed.data);
        router.refresh();
        copyInputRef.current?.focus();
      }
    });
  }

  const memberBlocked = member && (member.status === 'blocked' || member.status === 'inactive');
  const atLimit = member ? member.current_books >= member.max_books : false;
  const copyUnavailable = copy && copy.status !== 'available' && copy.status !== 'reserved';

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <UserRound className="size-4" aria-hidden />
            1. Identify member
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex gap-2">
            <div className="flex-1 space-y-1.5">
              <Label htmlFor="member-code">Admission / employee no.</Label>
              <Input
                id="member-code"
                autoFocus
                value={memberInput}
                onChange={(e) => setMemberInput(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && findMember()}
                placeholder="Scan or type…"
              />
            </div>
            <Button className="self-end" onClick={findMember} disabled={findingMember || !memberInput.trim()}>
              {findingMember ? <Loader2 className="size-4 animate-spin" aria-hidden /> : 'Find'}
            </Button>
          </div>

          {memberError && (
            <p className="flex items-center gap-1.5 text-sm text-destructive">
              <XCircle className="size-4" aria-hidden /> {memberError}
            </p>
          )}

          {member && (
            <div className="space-y-2 rounded-lg border p-3">
              <div className="flex items-center justify-between">
                <p className="font-medium">{member.display_name}</p>
                <Badge variant={member.status === 'active' ? 'success' : 'destructive'}>{member.status}</Badge>
              </div>
              <p className="text-sm text-muted-foreground">{member.membership_type_name}</p>
              <div className="flex flex-wrap gap-1.5">
                <Badge variant={atLimit ? 'destructive' : 'outline'}>
                  {member.current_books} / {member.max_books} books
                </Badge>
                {member.overdue_count > 0 && <Badge variant="destructive">{member.overdue_count} overdue</Badge>}
              </div>
              {memberBlocked && (
                <p className="text-sm text-destructive">This member cannot be issued books right now.</p>
              )}
              {!memberBlocked && atLimit && (
                <p className="text-sm text-destructive">Already at the maximum number of books.</p>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <ScanLine className="size-4" aria-hidden />
            2. Scan book
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex gap-2">
            <div className="flex-1 space-y-1.5">
              <Label htmlFor="copy-code">Barcode / accession no.</Label>
              <Input
                id="copy-code"
                ref={copyInputRef}
                value={copyInput}
                onChange={(e) => setCopyInput(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && findCopy()}
                placeholder="Scan or type…"
                disabled={!member || Boolean(memberBlocked) || atLimit}
              />
            </div>
            <Button
              className="self-end"
              onClick={findCopy}
              disabled={findingCopy || !copyInput.trim() || !member || Boolean(memberBlocked) || atLimit}
            >
              {findingCopy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : 'Find'}
            </Button>
          </div>

          {copyError && (
            <p className="flex items-center gap-1.5 text-sm text-destructive">
              <XCircle className="size-4" aria-hidden /> {copyError}
            </p>
          )}

          {copy && (
            <div className="space-y-2 rounded-lg border p-3">
              <p className="font-medium">{copy.book_title}</p>
              <p className="font-mono text-xs text-muted-foreground">
                {copy.accession_number} · {copy.barcode}
              </p>
              <Badge variant={copy.status === 'available' ? 'success' : copy.status === 'reserved' ? 'info' : 'destructive'}>
                {copy.status}
              </Badge>
              {copyUnavailable && (
                <p className="text-sm text-destructive">This copy is not available to issue.</p>
              )}

              <Button
                className="w-full"
                onClick={confirmIssue}
                disabled={issuing || Boolean(copyUnavailable)}
              >
                {issuing ? (
                  <Loader2 className="size-4 animate-spin" aria-hidden />
                ) : (
                  <CheckCircle2 className="size-4" aria-hidden />
                )}
                Issue this book
              </Button>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
