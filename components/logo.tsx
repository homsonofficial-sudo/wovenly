import Link from "next/link";
import { cn } from "@/lib/utils";

export function LogoMark({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 32 32"
      aria-hidden="true"
      className={cn("size-7 transition-transform duration-300 group-hover:rotate-3 group-hover:scale-105", className)}
    >
      <rect width="32" height="32" rx="8" fill="#1B2230" />
      <path
        d="M7 9c4 0 4 14 9 14s5-14 9-14"
        fill="none"
        stroke="#8B7CFF"
        strokeWidth="2.4"
        strokeLinecap="round"
      />
      <path
        d="M7 23c4 0 4-14 9-14s5 14 9 14"
        fill="none"
        stroke="#42D6B0"
        strokeWidth="2.4"
        strokeLinecap="round"
        opacity="0.85"
      />
    </svg>
  );
}

export function Logo({ href = "/" }: { href?: string }) {
  return (
    <Link
      href={href}
      className="group inline-flex min-h-10 items-center gap-2.5 font-semibold tracking-tight"
    >
      <LogoMark />
      <span className="text-lg">Wovenly</span>
    </Link>
  );
}
