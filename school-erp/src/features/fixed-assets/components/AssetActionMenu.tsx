import { MoreHorizontal, Eye, Edit, Reply, Send, FileClock } from '@/components/icon-set';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import type { FixedAsset } from '../useFixedAssets';

interface AssetActionMenuProps {
  asset: FixedAsset;
  onViewDetails: (asset: FixedAsset) => void;
  onEdit: (asset: FixedAsset) => void;
  onIssue: (asset: FixedAsset) => void;
  onReturn: (asset: FixedAsset) => void;
  onTransfer: (asset: FixedAsset) => void;
  onViewHistory: (asset: FixedAsset) => void;
}

export function AssetActionMenu({
  asset,
  onViewDetails,
  onEdit,
  onIssue,
  onReturn,
  onTransfer,
  onViewHistory,
}: AssetActionMenuProps) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" className="h-8 w-8 p-0">
          <span className="sr-only">Open menu</span>
          <MoreHorizontal className="h-4 w-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onClick={() => onViewDetails(asset)}>
          <Eye className="mr-2 h-4 w-4" />
          View Details
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => onEdit(asset)}>
          <Edit className="mr-2 h-4 w-4" />
          Edit
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => onIssue(asset)}>
          <Send className="mr-2 h-4 w-4" />
          Issue Asset
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => onReturn(asset)}>
          <Reply className="mr-2 h-4 w-4" />
          Return Asset
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => onTransfer(asset)}>
          <Send className="mr-2 h-4 w-4 rotate-90" />
          Transfer Asset
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => onViewHistory(asset)}>
          <FileClock className="mr-2 h-4 w-4" />
          View History
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
