import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { MoreVertical, Eye, Printer, Download, Trash2, Edit } from '@/components/icon-set';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, DropdownMenuSeparator } from '@/components/ui/dropdown-menu';
import Link from 'next/link';
import { formatDate } from '@/lib/format';

export interface AdjustmentTableRow {
  id: string;
  adjNo: string;
  store: string;
  type: string;
  reason: string;
  itemsCount: number;
  quantityImpact: number;
  date: string;
  createdBy: string;
  status: string;
}

export function AdjustmentTable({ adjustments }: { adjustments: AdjustmentTableRow[] }) {

  const getStatusBadge = (status: string) => {
    switch (status) {
      case 'applied':
        return <Badge className="bg-green-600">● Applied</Badge>;
      case 'draft':
        return <Badge variant="secondary">● Draft</Badge>;
      case 'cancelled':
        return <Badge variant="destructive">● Cancelled</Badge>;
      default:
        return <Badge variant="outline">{status}</Badge>;
    }
  };

  const getTypeIcon = (type: string) => {
    if (type.includes('Decrease') || type === 'Damage' || type === 'Loss' || type === 'Theft' || type === 'Expiry') {
      return <span className="text-red-500 font-bold mr-1">↓</span>;
    }
    return <span className="text-green-500 font-bold mr-1">↑</span>;
  };

  const formatImpact = (impact: number) => {
    if (impact > 0) return <span className="text-green-600 font-medium">+{impact} units</span>;
    if (impact < 0) return <span className="text-red-600 font-medium">{impact} units</span>;
    return <span>0 units</span>;
  };

  return (
    <div className="border rounded-md bg-card">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Adjustment No.</TableHead>
            <TableHead>Store</TableHead>
            <TableHead>Type</TableHead>
            <TableHead>Reason</TableHead>
            <TableHead>Items</TableHead>
            <TableHead>Quantity</TableHead>
            <TableHead>Date</TableHead>
            <TableHead>Created By</TableHead>
            <TableHead>Status</TableHead>
            <TableHead className="w-[50px]"></TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {adjustments.map((adj) => (
            <TableRow key={adj.id}>
              <TableCell className="font-medium">
                <Link href={`/inventory/adjustments/${adj.id}`} className="hover:underline text-primary-strong">
                  {adj.adjNo}
                </Link>
              </TableCell>
              <TableCell>{adj.store}</TableCell>
              <TableCell>
                <div className="flex items-center">
                  {getTypeIcon(adj.type)}
                  {adj.type}
                </div>
              </TableCell>
              <TableCell className="text-muted-foreground">{adj.reason}</TableCell>
              <TableCell>
                <Link href={`/inventory/adjustments/${adj.id}`} className="hover:underline">
                  {adj.itemsCount} items
                </Link>
              </TableCell>
              <TableCell>{formatImpact(adj.quantityImpact)}</TableCell>
              <TableCell>{formatDate(adj.date)}</TableCell>
              <TableCell>{adj.createdBy}</TableCell>
              <TableCell>{getStatusBadge(adj.status)}</TableCell>
              <TableCell>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="ghost" className="w-8 h-8 p-0">
                      <span className="sr-only">Open menu</span>
                      <MoreVertical className="w-4 h-4" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem asChild>
                      <Link href={`/inventory/adjustments/${adj.id}`}>
                        <Eye className="w-4 h-4 mr-2" /> View Details
                      </Link>
                    </DropdownMenuItem>
                    {adj.status === 'draft' && (
                      <DropdownMenuItem>
                        <Edit className="w-4 h-4 mr-2" /> Edit
                      </DropdownMenuItem>
                    )}
                    <DropdownMenuSeparator />
                    <DropdownMenuItem>
                      <Printer className="w-4 h-4 mr-2" /> Print
                    </DropdownMenuItem>
                    <DropdownMenuItem>
                      <Download className="w-4 h-4 mr-2" /> Export
                    </DropdownMenuItem>
                    {adj.status === 'draft' && (
                      <>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem className="text-destructive">
                          <Trash2 className="w-4 h-4 mr-2" /> Delete
                        </DropdownMenuItem>
                      </>
                    )}
                  </DropdownMenuContent>
                </DropdownMenu>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
