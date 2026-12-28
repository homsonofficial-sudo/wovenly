"use client";

import Link, { useLinkStatus } from "next/link";
import { usePathname } from "next/navigation";
import {
  BarChart3,
  FolderOpen,
  LayoutDashboard,
  Plus,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";
import {
  DASHBOARD_NAV,
  MOBILE_NAV,
  isNavActive,
} from "@/lib/dashboard/nav";

const ICONS: Record<string, LucideIcon> = {
  "/dashboard": LayoutDashboard,
  "/dashboard/websites": FolderOpen,
  "/dashboard/projects/new": Plus,
  "/dashboard/usage": BarChart3,
};

function PendingDot() {
  const { pending } = useLinkStatus();
  return pending ? (
    <span className="ml-auto size-2 animate-pulse rounded-full bg-accent" aria-hidden="true" />
  ) : null;
}

export function SidebarNav() {
  const pathname = usePathname() ?? "";
  return (
    <nav className="flex-1 space-y-1 px-3 py-4" aria-label="Workspace">
      {DASHBOARD_NAV.map((item) => {
        const Icon = ICONS[item.href];
        const active = isNavActive(pathname, item.href);
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "flex min-h-10 items-center gap-2.5 rounded-[10px] px-3 py-2 text-sm transition-colors duration-200",
              active
                ? "border border-accent/25 bg-elevated font-medium text-foreground"
                : "text-muted-foreground hover:bg-elevated hover:text-foreground",
            )}
          >
            <Icon
              className={cn("size-4", active && "text-accent")}
              aria-hidden="true"
            />
            {item.label}
            <PendingDot />
          </Link>
        );
      })}
    </nav>
  );
}

export function MobileTabBar() {
  const pathname = usePathname() ?? "";
  return (
    <nav
      aria-label="Workspace"
      className="fixed inset-x-0 bottom-0 z-20 border-t border-border bg-panel/95 backdrop-blur md:hidden"
      style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
    >
      <ul className="grid grid-cols-3">
        {MOBILE_NAV.map((item) => {
          const Icon = ICONS[item.href];
          const active = isNavActive(pathname, item.href);
          return (
            <li key={item.href}>
              <Link
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "flex min-h-14 flex-col items-center justify-center gap-1 px-2 py-2 text-xs transition-colors duration-200",
                  active
                    ? "font-medium text-accent"
                    : "text-muted-foreground active:text-foreground",
                )}
              >
                <Icon className="size-5" aria-hidden="true" />
                {item.shortLabel}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
