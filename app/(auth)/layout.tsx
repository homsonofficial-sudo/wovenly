import { Logo } from "@/components/logo";

export default function AuthLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <div className="relative flex flex-1 flex-col">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(50rem_24rem_at_50%_-10%,rgb(139_124_255/0.16),transparent),radial-gradient(40rem_20rem_at_90%_110%,rgb(66_214_176/0.10),transparent)]"
      />
      <header className="relative mx-auto flex w-full max-w-6xl px-4 py-6 sm:px-6">
        <Logo />
      </header>
      <main className="relative flex flex-1 items-start justify-center px-4 pb-16 pt-6 sm:items-center sm:pt-0">
        {children}
      </main>
      <footer className="relative pb-8 text-center font-mono text-xs text-muted-foreground">
        weave words into websites
      </footer>
    </div>
  );
}
