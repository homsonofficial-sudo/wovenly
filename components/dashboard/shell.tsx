import Link from "next/link";
import { BarChart3, FolderOpen, LayoutDashboard, LogOut, Settings } from "lucide-react";
import { Logo } from "@/components/logo";
import { Button } from "@/components/ui/button";
import { initials } from "@/lib/utils";
import { logoutAction } from "@/actions/auth";

export function DashboardShell({
  label,
  email,
  children,
}: {
  label: string;
  email?: string | null;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-1">
      <aside className="sticky top-0 hidden h-screen w-64 shrink-0 flex-col border-r border-border bg-panel md:flex">
        <div className="flex h-16 items-center border-b border-border px-5">
          <Logo href="/dashboard" />
        </div>
        <nav className="flex-1 space-y-1 px-3 py-4" aria-label="Workspace">
          <Link
            href="/dashboard"
            className="flex items-center gap-2.5 rounded-[10px] bg-elevated px-3 py-2 text-sm font-medium"
          >
            <LayoutDashboard className="size-4 text-accent" aria-hidden="true" />
            Dashboard
          </Link>
          <Link
            href="/dashboard"
            className="flex items-center gap-2.5 rounded-[10px] px-3 py-2 text-sm text-muted-foreground hover:bg-elevated hover:text-foreground"
          >
            <FolderOpen className="size-4" aria-hidden="true" />
            Websites
          </Link>
          <span className="flex items-center gap-2.5 rounded-[10px] px-3 py-2 text-sm text-muted-foreground">
            <BarChart3 className="size-4" aria-hidden="true" />
            Usage
            <span className="ml-auto font-mono text-[11px]">soon</span>
          </span>
          <Link
            href="/dashboard/settings"
            className="flex items-center gap-2.5 rounded-[10px] px-3 py-2 text-sm text-muted-foreground hover:bg-elevated hover:text-foreground"
          >
            <Settings className="size-4" aria-hidden="true" />
            Settings
          </Link>
        </nav>
        <div className="border-t border-border p-4">
          <div className="flex items-center gap-3">
            <span
              aria-hidden="true"
              className="flex size-9 shrink-0 items-center justify-center rounded-full bg-elevated text-xs font-semibold text-mint"
            >
              {initials(label)}
            </span>
            <div className="min-w-0">
              <p className="truncate text-sm font-medium">{label}</p>
              {email && label !== email && (
                <p className="truncate text-xs text-muted-foreground">{email}</p>
              )}
            </div>
          </div>
          <form action={logoutAction} className="mt-3">
            <Button type="submit" variant="secondary" size="sm" className="w-full">
              <LogOut aria-hidden="true" />
              Sign out
            </Button>
          </form>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-10 flex h-16 items-center justify-between border-b border-border bg-background/85 px-4 backdrop-blur sm:px-6">
          <div className="md:hidden">
            <Logo href="/dashboard" />
          </div>
          <p className="hidden font-mono text-xs text-muted-foreground md:block">
            dashboard
          </p>
          <Link
            href="/dashboard/settings"
            className="flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground md:hidden"
          >
            <Settings className="size-4" aria-hidden="true" />
            Settings
          </Link>
          <form action={logoutAction} className="md:hidden">
            <Button type="submit" variant="secondary" size="sm">
              <LogOut aria-hidden="true" />
              Sign out
            </Button>
          </form>
        </header>
        <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-10 sm:px-6">
          {children}
        </main>
      </div>
    </div>
  );
}
