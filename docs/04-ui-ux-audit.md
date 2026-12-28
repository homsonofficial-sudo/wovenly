# Wovenly UI/UX Audit — 28 Dec 2026

Fresh-eyes audit of the live product (M1–M6 functional) by surface.
Design language kept: dark `#090B10`, panel `#11151D`, elevated `#1B2230`,
violet `#8B7CFF`, mint `#42D6B0`, Geist + JetBrains Mono. Goal: Linear /
Vercel / v0-grade polish without touching functionality.

## What already works

- Coherent token system and one radius family (10px controls / 12px cards).
- Benefit-led landing copy, honest limits section, no invented stats.
- Real feedback states exist everywhere: loading, empty, error, success,
  dirty/save, provider diagnostics. Nothing is a fake screen.
- Muted text `#A0A8B7` on panel passes WCAG AA for body text (~7:1);
  mint on background passes for large/UI text.
- Workspace is genuinely usable: tabs, device toggle, chat, versions.

## Findings, ranked by impact

### P0 — trust & first impression

1. **Stale landing copy** (`app/page.tsx` "Where Wovenly is today" +
   final CTA): says project creation/AI generation are "next" and asks
   users to "be first in when project creation opens" — but all of it is
   live. A visitor who tries the product finds the marketing underselling
   reality; worse, it reads as unfinished. Fix copy to present tense.
2. **Hero lacks a focal moment** (`app/page.tsx`, `prompt-preview.tsx`):
   flat radial wash, headline same weight as section heads, composer
   doesn't invite typing (no focus glow, no examples). v0/Linear heroes
   make the input the hero. Add layered glow + woven-thread motif,
   gradient word, larger/tighter type, focus ring + glow on composer,
   example chips that fill the prompt.
3. **Cards are flat** (landing steps/benefits, dashboard projects):
   border only, no elevation, no hover response except dashboard border
   color. Everything reads same-importance. Add subtle top-light gradient,
   shadow, hover lift + violet border glow (transform only, reduced-motion
   safe).

### P1 — interaction quality

4. **Buttons**: `transition-colors` only; no press feedback, no shadow on
   primary, `sm` size is 32px (below 40px touch guidance) and used for
   nav/workspace actions. Add active scale, primary glow shadow, raise
   sm to 36px, default stays 40px.
5. **Inputs**: focus ring exists but no border-color shift or glow;
   placeholder = muted (ok) but fields look identical to cards. Add
   hover border, focus border-accent + soft ring, h-11 for auth comfort.
6. **Focus visibility is inconsistent**: primitives have focus-visible
   rings, but raw links/buttons in workspace tabs, chat chips, file rows,
   dashboard cards rely on hover only. Keyboard users lose place. Global
   `:focus-visible` fallback ring in globals.css.
7. **Workspace tabs** (`workspace.tsx`): active state is background only,
   targets ~32px on mobile. Add underline/pill indicator, min-h-10,
   aria-pressed already present — keep.
8. **Chat**: bubbles same radius/weight for user vs assistant; suggestion
   chips tiny (py-1). Differentiate user (violet tint, right) vs assistant
   (elevated, left), bigger chips with hover border-accent.
9. **Scrollbars** default OS style breaks the dark immersion in workspace
   panes/chat/file tree. Thin dark custom scrollbars.
10. **Dirty/save visibility**: dot + text exists but low contrast in busy
    header. Make unsaved pill amber-tinted with pulse dot (reduced-motion
    safe); Save button already primary.

### P2 — consistency & detail

11. **Status badges** (`project-ui.tsx`): check contrast of draft/error
    variants; add dot + ring for scanability.
12. **Empty states**: dashboard empty state is good but grey-on-grey;
    add mint/violet glow ring around icon, stronger CTA. Workspace
    no-files state similar.
13. **Section rhythm**: landing sections all py-20 with identical heads;
    add eyebrow labels (mono, mint) + slightly larger heads for hierarchy.
14. **Footer** minimal to the point of unfinished; add tagline + nav links.
15. **Auth card**: flat; add gradient border glow + larger title; error
    banner lacks icon; success already good.
16. **Motion**: Reveal 700ms is elegant; but hover transitions elsewhere
    are instant or color-only. Standardise 150–250ms ease-out; respect
    `prefers-reduced-motion` globally (currently only Reveal + scroll).
17. **Mobile**: landing nav ok; workspace header wraps to 2–3 rows
    (acceptable) but device toggle + export + save crowd; icon-only
    labels already hide on small. Dashboard search/sort stack fine.
    Composer button full-width on very small screens would help.
18. **Selection color** exists (violet 35%) — keep, add foreground.
19. **Typography**: mono accents good; add `text-balance` to headings,
    `antialiased` already on body via layout.
20. **Preview framing**: white iframe flush to pane; add ring + shadow +
    subtle checker/dark backdrop so site edges read as a device canvas.

## Implemented in this pass

P0 1–3, P1 4–10, P2 11–16, 18, 20, and mobile composer CTA. Deferred:
visual element selection, asset uploads, version diff (product features,
not polish), custom illustration set, light theme.

## Follow-up audit (live, 2026-12-28) — navigation

Found by logging in as a real user after the polish pass:

21. **"Websites" sidebar item went nowhere new**: it linked to
    `/dashboard`, same as Dashboard, so tapping it on the dashboard
    appeared broken. Fixed: real `/dashboard/websites` page listing
    all websites with search/sort; dashboard now shows welcome +
    recent 6 + "View all websites". Old `?q=&sort=` dashboard links
    redirect to the websites page.
22. **Dead "Usage soon" item**: non-clickable placeholder. Fixed:
    real `/dashboard/usage` page from `usage_records` (calls this
    month by kind/model, tokens, success/failure).
23. **No mobile navigation**: sidebar hidden on phones left only
    logo + sign out. Fixed: fixed bottom tab bar (Home / Websites /
    New, 56px targets, safe-area padding, active state); content
    padded so nothing hides behind it. Workspace route does not use
    the dashboard shell, so no tab bar there.
24. **Login error flash**: successful login briefly showed
    "Something went wrong. Please try again." Cause: the auth form's
    try/catch swallowed Next's redirect throw from the server action
    and set an error state before navigation landed. Fixed with
    `unstable_rethrow` so redirects propagate; genuine errors still
    show, and the button stays in its pending state during redirect.
25. Sidebar active state was hardcoded to Dashboard. Fixed: client
    nav with `usePathname`; project pages highlight Websites, the
    create page highlights New website.
