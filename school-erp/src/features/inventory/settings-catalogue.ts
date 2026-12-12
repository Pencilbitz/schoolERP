import {
  CalendarClock,
  FileText,
  Hash,
  ListTree,
  MapPin,
  PackageCheck,
  ShoppingCart,
  Sliders,
  Tags,
  UserCheck,
  Warehouse,
  type LucideIcon,
} from '@/components/icons';

/**
 * Everything a school configures about inventory, grouped the way it's worked
 * through: what an item is, where it's kept, how it's bought, how it moves,
 * and what it prints as. Mirrors `@/features/fees/settings-catalogue` — see
 * that file for why this is data rather than markup, and why the unbuilt
 * entries are listed at all rather than omitted.
 */

export interface InventorySettingEntry {
  title: string;
  description: string;
  icon: LucideIcon;
  tone: 'primary' | 'success' | 'warning' | 'info' | 'destructive' | 'neutral';
  /** Null while the screen does not exist. The tile is shown, greyed and badged. */
  href: string | null;
}

export interface InventorySettingSection {
  title: string;
  description: string;
  entries: InventorySettingEntry[];
}

export const INVENTORY_SETTINGS: InventorySettingSection[] = [
  {
    title: 'Items',
    description: 'How items are classified, and what an item record holds',
    entries: [
      {
        title: 'Item Category',
        description: 'The top-level grouping for inventory items, such as consumable, non-consumable, fixed asset or perishable',
        icon: Tags,
        tone: 'primary',
        href: '/inventory/categories',
      },
      {
        title: 'Item Sub-Category',
        description: 'A second level under each category, with its own reorder defaults',
        icon: ListTree,
        tone: 'info',
        href: '/inventory/sub-categories',
      },
      {
        title: 'Item Configuration',
        description: 'Default UOM, barcode format and other item-master-wide defaults',
        icon: Sliders,
        tone: 'neutral',
        href: '/inventory/item-configuration',
      },
    ],
  },
  {
    title: 'Storage',
    description: 'Where stock is kept',
    entries: [
      {
        title: 'Store',
        description: 'The places stock is kept, such as Main Store, Kitchen Store and Lab Store',
        icon: Warehouse,
        tone: 'warning',
        href: '/inventory/stores',
      },
    ],
  },
  {
    title: 'Procurement',
    description: 'Numbering, approvals and the rules a purchase follows',
    entries: [
      {
        title: 'Auto-Numbering',
        description: 'Number formats for quotations, purchase orders, GRNs and returns',
        icon: Hash,
        tone: 'success',
        href: '/procurement/settings/auto-numbering',
      },
      {
        title: 'Approver Settings',
        description: 'Turn quotation and PO approval on or off, and who approves them',
        icon: UserCheck,
        tone: 'destructive',
        href: '/procurement/settings/approvers',
      },
      {
        title: 'Purchase Configuration',
        description: 'Default tax, rounding and terms applied to new purchase orders',
        icon: ShoppingCart,
        tone: 'primary',
        href: '/procurement/settings/purchase-configuration',
      },
      {
        title: 'Transaction Date Settings',
        description: 'How far back a GRN, issue or transfer may be back-dated',
        icon: CalendarClock,
        tone: 'warning',
        href: '/procurement/settings/transaction-date',
      },
    ],
  },
  {
    title: 'Operations',
    description: 'Bundled items and where fixed assets are tracked',
    entries: [
      {
        title: 'Kit',
        description: 'Group items that are issued together, such as an admission kit or a lab kit',
        icon: PackageCheck,
        tone: 'success',
        href: '/inventory/kit-master',
      },
      {
        title: 'Locations',
        description: 'Where fixed assets are located, such as buildings, floors and rooms',
        icon: MapPin,
        tone: 'info',
        href: '/inventory/locations',
      },
      {
        title: 'Inventory Users',
        description: 'Manage specialized users for the inventory system',
        icon: UserCheck,
        tone: 'primary',
        href: '/settings/inventory/users',
      },
    ],
  },
  {
    title: 'Printables',
    description: 'What inventory documents look like on paper',
    entries: [
      {
        title: 'Inventory Template Settings',
        description: 'Design the printable layout for GRNs, issue slips and stock reports',
        icon: FileText,
        tone: 'neutral',
        href: '/inventory/template-settings',
      },
    ],
  },
];

/** How many of the eleven are actually reachable. Printed on the page. */
export function inventorySettingsBuilt(): { built: number; total: number } {
  const all = INVENTORY_SETTINGS.flatMap((section) => section.entries);
  return { built: all.filter((entry) => entry.href).length, total: all.length };
}
