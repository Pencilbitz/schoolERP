'use client';

import { useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle, CardDescription, CardFooter } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { Check, X, AlertTriangle } from '@/components/icon-set';
import { Badge } from '@/components/ui/badge';

export function PhysicalVerificationForm({ assetId }: { assetId?: string }) {
  const [isLocationConfirmed, setIsLocationConfirmed] = useState<boolean | null>(null);
  const [isCustodianConfirmed, setIsCustodianConfirmed] = useState<boolean | null>(null);
  const [isSerialConfirmed, setIsSerialConfirmed] = useState<boolean | null>(null);
  const [condition, setCondition] = useState<string>('good');

  return (
    <div className="flex flex-col gap-6">
      <Card>
        <CardHeader>
          <CardTitle>Verification Session</CardTitle>
          <CardDescription>Details about this verification run</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 md:grid-cols-2">
          <div className="flex flex-col gap-2">
            <Label>Verification Type</Label>
            <Select defaultValue="full">
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="full">Full Verification</SelectItem>
                <SelectItem value="spot">Spot Check</SelectItem>
                <SelectItem value="annual">Annual Verification</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="flex flex-col gap-2">
            <Label>Assigned Verifier</Label>
            <Input value="Sanjai" disabled />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Physical Verification</CardTitle>
          <CardDescription>Confirm the physical attributes of the selected asset</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-8">
          
          {/* Location */}
          <div className="flex flex-col gap-4 p-4 border rounded-lg bg-slate-50 dark:bg-slate-900/50">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h4 className="font-semibold">Location</h4>
                <p className="text-sm text-muted-foreground">Expected: Head Office → Floor 2 → IT Room</p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button 
                  variant={isLocationConfirmed === true ? "default" : "outline"} 
                  className={isLocationConfirmed === true ? "bg-green-600 hover:bg-green-700" : ""}
                  onClick={() => setIsLocationConfirmed(true)}
                >
                  <Check className="w-4 h-4 mr-2" /> Confirmed
                </Button>
                <Button 
                  variant={isLocationConfirmed === false ? "destructive" : "outline"}
                  onClick={() => setIsLocationConfirmed(false)}
                >
                  <X className="w-4 h-4 mr-2" /> Mismatch
                </Button>
              </div>
            </div>
            {isLocationConfirmed === false && (
              <div className="flex flex-col gap-2 pt-4 mt-2 border-t border-dashed">
                <Label className="text-destructive flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4" /> The recorded location does not match.
                </Label>
                <Select>
                  <SelectTrigger>
                    <SelectValue placeholder="Select actual location" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="branch_1">Branch 1</SelectItem>
                    <SelectItem value="branch_2">Branch 2</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            )}
          </div>

          {/* Custodian */}
          <div className="flex flex-col gap-4 p-4 border rounded-lg bg-slate-50 dark:bg-slate-900/50">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h4 className="font-semibold">Custodian</h4>
                <p className="text-sm text-muted-foreground">Expected: Sanjai</p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button 
                  variant={isCustodianConfirmed === true ? "default" : "outline"} 
                  className={isCustodianConfirmed === true ? "bg-green-600 hover:bg-green-700" : ""}
                  onClick={() => setIsCustodianConfirmed(true)}
                >
                  <Check className="w-4 h-4 mr-2" /> Confirmed
                </Button>
                <Button 
                  variant={isCustodianConfirmed === false ? "destructive" : "outline"}
                  onClick={() => setIsCustodianConfirmed(false)}
                >
                  <X className="w-4 h-4 mr-2" /> Mismatch
                </Button>
              </div>
            </div>
            {isCustodianConfirmed === false && (
              <div className="flex flex-col gap-2 pt-4 mt-2 border-t border-dashed">
                <Label className="text-destructive flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4" /> The person responsible does not match the record.
                </Label>
                <Input placeholder="Enter actual custodian name..." />
              </div>
            )}
          </div>

          {/* Serial Number */}
          <div className="flex flex-col gap-4 p-4 border rounded-lg bg-slate-50 dark:bg-slate-900/50">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h4 className="font-semibold">Serial Number</h4>
                <p className="text-sm text-muted-foreground">Expected: SN-8K92XX</p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button 
                  variant={isSerialConfirmed === true ? "default" : "outline"} 
                  className={isSerialConfirmed === true ? "bg-green-600 hover:bg-green-700" : ""}
                  onClick={() => setIsSerialConfirmed(true)}
                >
                  <Check className="w-4 h-4 mr-2" /> Confirmed
                </Button>
                <Button 
                  variant={isSerialConfirmed === false ? "destructive" : "outline"}
                  onClick={() => setIsSerialConfirmed(false)}
                >
                  <X className="w-4 h-4 mr-2" /> Mismatch
                </Button>
              </div>
            </div>
            {isSerialConfirmed === false && (
              <div className="flex flex-col gap-2 pt-4 mt-2 border-t border-dashed">
                <Label className="text-destructive flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4" /> The serial number does not match.
                </Label>
                <Input placeholder="Enter observed serial number..." />
              </div>
            )}
          </div>

          {/* Condition */}
          <div className="flex flex-col gap-4 p-4 border rounded-lg">
            <h4 className="font-semibold">Condition</h4>
            <div className="flex flex-wrap gap-2">
              {['good', 'fair', 'damaged', 'critical'].map((c) => (
                <Button 
                  key={c}
                  variant={condition === c ? "default" : "outline"}
                  onClick={() => setCondition(c)}
                  className="capitalize"
                >
                  {c}
                </Button>
              ))}
            </div>
            {(condition === 'damaged' || condition === 'critical') && (
              <div className="flex flex-col gap-2 pt-4 mt-2 border-t border-dashed">
                <Label>Damage Description</Label>
                <Textarea placeholder="Describe the damage..." />
                <Label className="mt-2">Photo / Evidence</Label>
                <Input type="file" />
              </div>
            )}
          </div>

          {/* Notes */}
          <div className="flex flex-col gap-2 p-4">
            <Label>Verification Notes</Label>
            <Textarea placeholder="Any extra notes..." />
          </div>

        </CardContent>
        <CardFooter className="flex flex-wrap items-center justify-between gap-3 p-6 bg-slate-50 dark:bg-slate-900">
          <div className="flex flex-col">
            <span className="text-sm font-semibold">Verification Result</span>
            {isLocationConfirmed === false || isCustodianConfirmed === false || isSerialConfirmed === false ? (
              <Badge variant="destructive" className="mt-1">Difference found</Badge>
            ) : (
              <Badge className="mt-1 bg-green-600 hover:bg-green-700">Ready to Verify</Badge>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline">Cancel</Button>
            <Button>Complete Verification</Button>
          </div>
        </CardFooter>
      </Card>
    </div>
  );
}
