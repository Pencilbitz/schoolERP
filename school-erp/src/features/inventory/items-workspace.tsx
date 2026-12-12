'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Plus, Search, Pencil, Trash2 } from '@/components/icon-set';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Switch } from '@/components/ui/switch';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { notifyActionFailure } from '@/components/feedback/notice';
import { ShowMoreRows, useRowBatches } from '@/components/shared/row-batches';
import type { InventoryCategoryRow, InventoryItemRow } from '@/types/database';
import { toggleItemStatus, toggleItemOnline, deleteItem } from './actions';
import { toast } from 'sonner';

/**
 * The columns this table draws, and the page reads exactly these. Every item is
 * serialised into the page, so add a column here and to the page's `select`
 * together rather than going back to `*`.
 */
export type ConfiguredItem = Pick<
  InventoryItemRow,
  'id' | 'name' | 'code' | 'image_url' | 'category_id' | 'uom' | 'is_active' | 'show_online'
>;

export function ItemsWorkspace({
  initialItems,
  categories,
}: {
  initialItems: ConfiguredItem[];
  categories: Pick<InventoryCategoryRow, 'id' | 'name'>[];
}) {
  const [items, setItems] = useState(initialItems);
  const [search, setSearch] = useState('');

  const needle = search.toLowerCase();
  const filteredItems = items.filter(
    (item) => item.name.toLowerCase().includes(needle) || item.code.toLowerCase().includes(needle),
  );
  // Drawn a batch at a time; search still runs over every item.
  const table = useRowBatches(filteredItems);
  const categoryName = new Map(categories.map((category) => [category.id, category.name]));

  const handleStatusToggle = async (id: string, active: boolean) => {
    setItems(items.map((i) => i.id === id ? { ...i, is_active: active } : i));
    const result = await toggleItemStatus(id, active);
    if (!result.ok) {
      setItems(items); // revert
      notifyActionFailure(result);
    } else {
      toast.success('Status updated.');
    }
  };

  const handleOnlineToggle = async (id: string, online: boolean) => {
    setItems(items.map((i) => i.id === id ? { ...i, show_online: online } : i));
    const result = await toggleItemOnline(id, online);
    if (!result.ok) {
      setItems(items); // revert
      notifyActionFailure(result);
    } else {
      toast.success('Online visibility updated');
    }
  };

  const handleDelete = async (id: string) => {
    if (!confirm('Delete this item?')) return;
    const result = await deleteItem(id);
    if (result.ok) {
      setItems(items.filter((i) => i.id !== id));
      toast.success('Item deleted.');
    } else {
      notifyActionFailure(result);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex justify-between items-center bg-white p-4 rounded-lg border shadow-sm">
        <div className="relative w-72">
          <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-slate-500" />
          <Input 
            placeholder="Search items..." 
            className="pl-9" 
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <Button asChild>
          <Link href="/inventory/item-configuration/new">
            <Plus className="mr-2 h-4 w-4" /> Create Item
          </Link>
        </Button>
      </div>

      <div className="bg-white rounded-lg border shadow-sm overflow-hidden">
        <Table>
          <TableHeader className="bg-slate-50">
            <TableRow>
              <TableHead>Item Name</TableHead>
              <TableHead>Code</TableHead>
              <TableHead>Category</TableHead>
              <TableHead>Unit</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Show Online</TableHead>
              <TableHead className="text-right">Actions</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {filteredItems.length === 0 ? (
              <TableRow>
                <TableCell colSpan={7} className="text-center py-8 text-slate-500">
                  No items found.
                </TableCell>
              </TableRow>
            ) : (
              table.shown.map((item) => (
                <TableRow key={item.id}>
                  <TableCell className="flex items-center gap-3">
                    <Avatar className="h-8 w-8">
                      <AvatarImage src={item.image_url ?? undefined} />
                      <AvatarFallback>{item.name.substring(0, 2).toUpperCase()}</AvatarFallback>
                    </Avatar>
                    <span className="font-medium">{item.name}</span>
                  </TableCell>
                  <TableCell>{item.code}</TableCell>
                  <TableCell>
                    {categoryName.get(item.category_id) || 'Unknown'}
                  </TableCell>
                  <TableCell>{item.uom}</TableCell>
                  <TableCell>
                    <Switch 
                      checked={item.is_active} 
                      onCheckedChange={(c) => handleStatusToggle(item.id, c)} 
                    />
                  </TableCell>
                  <TableCell>
                    <Switch 
                      checked={item.show_online} 
                      onCheckedChange={(c) => handleOnlineToggle(item.id, c)} 
                    />
                  </TableCell>
                  <TableCell className="text-right space-x-2">
                    <Button
                      variant="ghost"
                      size="icon"
                      disabled
                      title="Editing is not available from this screen yet. Use Inventory, then Items."
                    >
                      <Pencil className="h-4 w-4 text-slate-500" />
                    </Button>
                    <Button variant="ghost" size="icon" onClick={() => handleDelete(item.id)}>
                      <Trash2 className="h-4 w-4 text-red-500" />
                    </Button>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
        <ShowMoreRows
          hidden={table.hidden}
          batch={table.batch}
          onShowMore={table.showMore}
          noun="items"
        />
      </div>
    </div>
  );
}
