export interface DashboardNavItem {
  href: string;
  label: string;
  /** Short label for the mobile tab bar. */
  shortLabel: string;
}

export const DASHBOARD_NAV: DashboardNavItem[] = [
  { href: "/dashboard", label: "Dashboard", shortLabel: "Home" },
  { href: "/dashboard/websites", label: "Websites", shortLabel: "Websites" },
  {
    href: "/dashboard/projects/new",
    label: "New website",
    shortLabel: "New",
  },
  { href: "/dashboard/usage", label: "Usage", shortLabel: "Usage" },
];

/** Mobile tab bar: the three destinations phone users need most. */
export const MOBILE_NAV: DashboardNavItem[] = DASHBOARD_NAV.slice(0, 3);

/**
 * Which nav item is active for a pathname. Project pages belong to
 * Websites (they are one of your websites); the create page belongs
 * to New website. Dashboard is exact-match only so it does not stay
 * lit on every sub-route.
 */
export function isNavActive(pathname: string, href: string): boolean {
  if (href === "/dashboard") return pathname === "/dashboard";
  if (href === "/dashboard/projects/new")
    return pathname === "/dashboard/projects/new";
  if (href === "/dashboard/websites")
    return (
      pathname === "/dashboard/websites" ||
      (pathname.startsWith("/dashboard/projects/") &&
        pathname !== "/dashboard/projects/new")
    );
  return pathname === href || pathname.startsWith(`${href}/`);
}
