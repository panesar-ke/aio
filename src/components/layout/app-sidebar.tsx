import type { Route } from 'next';

import {
  ArrowLeftRightIcon,
  AwardIcon,
  BadgeIcon,
  BanknoteArrowDownIcon,
  CircleGaugeIcon,
  ClipboardListIcon,
  CornerUpLeftIcon,
  FileIcon,
  FileTextIcon,
  HeartHandshakeIcon,
  LineChartIcon,
  ListCheckIcon,
  ListTreeIcon,
  type LucideIcon,
  PackageIcon,
  ReceiptIcon,
  ReceiptTextIcon,
  RecycleIcon,
  TabletSmartphoneIcon,
  Users2,
  Users2Icon,
  UserSearchIcon,
  UsersIcon,
  WarehouseIcon,
  WrenchIcon,
} from 'lucide-react';
import Link from 'next/link';

import type { Permission } from '@/lib/permissions/catalog';

import Logo from '@/components/layout/logo';
import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
} from '@/components/ui/sidebar';
import { Skeleton } from '@/components/ui/skeleton';
import { getCurrentUserPermissions } from '@/lib/permissions/service';

export async function AppSidebar({
  ...props
}: React.ComponentProps<typeof Sidebar>) {
  const permissions = await getCurrentUserPermissions();
  const navItems = NAV_ITEMS.filter((item) =>
    item.permissions.some((permission) => permissions.has(permission)),
  ).map((group) => ({
    ...group,
    items: group.items.filter(
      (item) =>
        !item.permissions ||
        item.permissions.some((permission) => permissions.has(permission)),
    ),
  }));
  return (
    <Sidebar collapsible='icon' {...props}>
      <SidebarHeader>
        <Logo />
      </SidebarHeader>
      <SidebarContent>
        <NavItems items={navItems} />
      </SidebarContent>
      <SidebarRail />
    </Sidebar>
  );
}

export function SidebarSkeleton() {
  return (
    <Sidebar collapsible='icon'>
      <SidebarHeader>
        <Logo />
      </SidebarHeader>
      <SidebarContent>
        <SidebarMenu>
          {Array.from({ length: 5 }).map((_, index) => (
            <SidebarMenuItem key={index}>
              <SidebarMenuButton>
                <Skeleton className='size-4' />
                <Skeleton className='w-56 h-4' />
                <Skeleton className='size-4' />
              </SidebarMenuButton>
            </SidebarMenuItem>
          ))}
        </SidebarMenu>
      </SidebarContent>
      <SidebarRail />
    </Sidebar>
  );
}

type NavItem = {
  title: string;
  items: Array<{
    icon: LucideIcon;
    label: string;
    href: Route;
    /** When set, the item shows only for users holding one of these. */
    permissions?: Array<Permission>;
  }>;
  permissions: Array<Permission>;
};
const NAV_ITEMS: Array<NavItem> = [
  {
    title: 'Admin',
    items: [
      { icon: Users2, label: 'Users', href: '/admin/users' },
      {
        icon: ListTreeIcon,
        label: 'Active Sessions',
        href: '/admin/active-sessions',
      },
    ],
    permissions: ['admin:admin'],
  },
  {
    title: 'Procurement',
    items: [
      {
        label: 'Dashboard',
        href: '/procurement',
        icon: CircleGaugeIcon,
      },
      {
        label: 'Material Requisitions',
        href: '/procurement/material-requisition',
        icon: ClipboardListIcon,
      },
      {
        label: 'Purchase Orders',
        href: '/procurement/purchase-order',
        icon: ListCheckIcon,
      },
      {
        label: 'Vendors',
        href: '/procurement/vendors',
        icon: Users2Icon,
      },
      {
        label: 'Products',
        href: '/procurement/products',
        icon: PackageIcon,
      },
      {
        label: 'Services',
        href: '/procurement/services',
        icon: WrenchIcon,
      },
      {
        label: 'PO Register',
        href: '/procurement/order-register',
        icon: FileIcon,
      },
      {
        label: 'Purchase By Product/Project',
        href: '/procurement/order-by-criteria',
        icon: FileTextIcon,
      },
      {
        label: 'Top Vendors',
        href: '/procurement/top-vendors',
        icon: AwardIcon,
      },
    ],
    permissions: ['procurement:admin', 'procurement:standard'],
  },
  {
    title: 'Stores',
    permissions: ['store:admin', 'store:standard'],
    items: [
      {
        label: 'Stores',
        href: '/store/stores',
        icon: WarehouseIcon,
      },
      {
        label: 'Goods Received Note',
        href: '/store/grn',
        icon: ReceiptIcon,
      },
      {
        label: 'Material Transfer',
        href: '/store/transfers',
        icon: ArrowLeftRightIcon,
      },
      {
        label: 'Material Issues',
        href: '/store/issues',
        icon: CornerUpLeftIcon,
      },
      {
        label: 'Material Conversion',
        href: '/store/conversion',
        icon: RecycleIcon,
      },
      {
        label: 'Stock Movement Report',
        href: '/store/stock-movement-report',
        icon: LineChartIcon,
      },
    ],
  },
  {
    title: 'Human Resources',
    permissions: ['hr:admin', 'hr:standard'],
    items: [
      {
        label: 'Employees',
        href: '/human-resources/employees',
        icon: UsersIcon,
      },
      {
        label: 'Leave Management',
        href: '/human-resources/leave-management',
        icon: ListCheckIcon,
      },
      {
        label: 'TCMS Users',
        href: '/admin/tcms-users',
        icon: UserSearchIcon,
        permissions: ['hr:admin'],
      },
    ],
  },
  {
    title: 'IT',
    permissions: ['it:admin', 'it:standard'],
    items: [
      {
        label: 'Dashboard',
        href: '/it',
        icon: CircleGaugeIcon,
      },
      {
        label: 'Expenses & Budgeting',
        href: '/it/expenses-budgeting',
        icon: BanknoteArrowDownIcon,
      },
      {
        label: 'Assets Management',
        href: '/it/assets',
        icon: TabletSmartphoneIcon,
      },
      {
        label: 'Licenses',
        href: '/it/licenses',
        icon: BadgeIcon,
      },
    ],
  },
  {
    title: 'Sales',
    permissions: ['sales:admin', 'sales:standard'],
    items: [
      {
        label: 'Dashboard',
        href: '/sales/dashboard',
        icon: CircleGaugeIcon,
      },
      {
        label: 'Leads',
        href: '/sales/leads',
        icon: HeartHandshakeIcon,
      },
      {
        label: 'Accounts',
        href: '/sales/accounts',
        icon: UsersIcon,
      },
      {
        label: 'Sales Orders',
        href: '/sales/orders',
        icon: ReceiptTextIcon,
      },
      // {
      //   label: "Licenses",
      //   href: "/it/licenses",
      //   icon: BadgeIcon,
      // },
    ],
  },
];

function NavItems({ items }: { items: Array<NavItem> }) {
  return (
    <>
      {items.map((item, index) => (
        <SidebarGroup
          key={index}
          className='group-data-[collapsible=icon]:hidden'
        >
          <SidebarGroupLabel>{item.title}</SidebarGroupLabel>
          {item.items.map((item, index) => (
            <SidebarMenuItem key={index}>
              <SidebarMenuButton asChild>
                <Link href={item.href} prefetch={false}>
                  <item.icon className='size-4' />
                  <span className='text-[12px] font-medium'>{item.label}</span>
                </Link>
              </SidebarMenuButton>
            </SidebarMenuItem>
          ))}
        </SidebarGroup>
      ))}
    </>
  );
}
//logout action
// async function handleLogout() {
//   await logoutAction();
// }
