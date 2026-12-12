import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { MoreVertical, Eye, ClipboardCheck, History } from '@/components/icon-set';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';

export function AssetVerificationTable() {
  const assets = [
    {
      id: 'FA-000124',
      name: 'Dell Latitude 5440',
      category: 'IT Equipment',
      location: 'Head Office',
      custodian: 'Sanjai',
      serial: 'SN-8K92XX',
      lastVerified: '19 Aug 2026',
      condition: 'Good',
      status: 'Verified',
    },
    {
      id: 'FA-000219',
      name: 'HP LaserJet Printer',
      category: 'Office Equipment',
      location: 'Branch Office',
      custodian: 'Arun',
      serial: 'TAG-00219',
      lastVerified: '-',
      condition: '-',
      status: 'Pending',
    },
    {
      id: 'FA-000310',
      name: 'Projector',
      category: 'IT Equipment',
      location: 'Training Room',
      custodian: 'Deepak',
      serial: 'TAG-00310',
      lastVerified: '18 Aug 2026',
      condition: 'Damaged',
      status: 'Discrepancy',
    }
  ];

  const getStatusBadge = (status: string) => {
    switch (status) {
      case 'Verified':
        return <Badge variant="default" className="bg-green-600">✓ Verified</Badge>;
      case 'Pending':
        return <Badge variant="secondary">● Pending</Badge>;
      case 'Discrepancy':
        return <Badge variant="destructive">Difference found</Badge>;
      default:
        return <Badge variant="outline">{status}</Badge>;
    }
  };

  return (
    <div className="border rounded-md">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Asset ID</TableHead>
            <TableHead>Asset Name</TableHead>
            <TableHead>Location</TableHead>
            <TableHead>Custodian</TableHead>
            <TableHead>Serial/Tag</TableHead>
            <TableHead>Last Verified</TableHead>
            <TableHead>Condition</TableHead>
            <TableHead>Status</TableHead>
            <TableHead className="w-[50px]"></TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {assets.map((asset) => (
            <TableRow key={asset.id}>
              <TableCell className="font-medium">{asset.id}</TableCell>
              <TableCell>
                <div className="flex flex-col">
                  <span>{asset.name}</span>
                  <span className="text-xs text-muted-foreground">{asset.category}</span>
                </div>
              </TableCell>
              <TableCell>{asset.location}</TableCell>
              <TableCell>{asset.custodian}</TableCell>
              <TableCell>{asset.serial}</TableCell>
              <TableCell>{asset.lastVerified}</TableCell>
              <TableCell>{asset.condition}</TableCell>
              <TableCell>{getStatusBadge(asset.status)}</TableCell>
              <TableCell>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="ghost" className="w-8 h-8 p-0">
                      <span className="sr-only">Open menu</span>
                      <MoreVertical className="w-4 h-4" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem>
                      <Eye className="w-4 h-4 mr-2" /> View Asset
                    </DropdownMenuItem>
                    <DropdownMenuItem>
                      <ClipboardCheck className="w-4 h-4 mr-2" /> Verify Asset
                    </DropdownMenuItem>
                    <DropdownMenuItem>
                      <History className="w-4 h-4 mr-2" /> View History
                    </DropdownMenuItem>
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
