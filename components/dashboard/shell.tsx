import { LogOut } from "lucide-react";
import { MobileTabBar, SidebarNav } from "@/components/dashboard/nav";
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
        <SidebarNav />
        <div className="border-t border-border p-4">
          <div className="flex items-center gap-3">
            <span
              aria-hidden="true"
              className="flex size-9 shrink-0 items-center justify-center rounded-full border border-mint/30 bg-mint/10 text-xs font-semibold text-mint"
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
          <form action={logoutAction} className="md:hidden">
            <Button type="submit" variant="secondary" size="sm">
              <LogOut aria-hidden="true" />
              Sign out
            </Button>
          </form>
        </header>
        <main className="mx-auto w-full max-w-5xl flex-1 px-4 pb-28 pt-10 sm:px-6 md:pb-10">
          {children}
        </main>
      </div>
      <MobileTabBar />
    </div>
  );
}
