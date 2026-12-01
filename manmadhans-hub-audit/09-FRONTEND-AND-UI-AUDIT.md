# 09 — Frontend & UI Preservation Audit

> [!IMPORTANT]
> **UI Preservation Rule:** Per project governance, **the existing visual design, layout, typography, color palette, theme tokens, and navigation structure are protected**. This audit separates **functional/a11y/performance UI defects** from design choices and proposes zero visual redesigns.

---

## 1. Visual Consistency & Theme Integrity

- **Light/Dark Theme Desynchronization (`Navbar.tsx` vs `ThemeToggle.tsx` & `AppProviders.tsx`):**
  - `AppProviders.tsx:11` uses `next-themes` (`attribute="data-theme"`, `defaultTheme="dark"`), which `ThemeToggle.tsx` and `Background3D.tsx` read via `useTheme()`.
  - `Navbar.tsx:24-26, 54-59` bypasses `useTheme()` and manually mutates `document.documentElement.setAttribute("data-theme", ...)` and `localStorage.getItem("theme")`, causing navbar state to fall out of sync with `Background3D` and dashboard toggles.
- **Contrast & Hardcoded Dark Colors in Light Mode:**
  - `ToastContext.tsx:127, 155` & `Toast.tsx:64`: Hardcoded dark background (`#0c141c`) paired with `text-[var(--text)]` (dark `#0F172A` in light theme!) renders near-invisible dark text on dark toast cards in light mode.
  - `ConfirmModal.tsx:25`: Danger button uses `text-[var(--text)]` on `bg-rose-500` (dark text on red in light mode).
  - `SecuritySettings.tsx:280`: Save Profile button uses `text-white` over `bg-[var(--neon)]`, inconsistent with `text-black` used elsewhere.
  - `FeatureFlags.tsx:105,107,113`: Uses `text-emerald-400/20` (fails contrast) and invalid Tailwind class `text-muted` instead of `text-[var(--muted)]`.
- **Empty / Redundant Files:**
  - `components/layout/Footer.tsx` is `0` bytes (empty), while `Home.tsx:1327-1342` inlines a footer with 8 dead `href="#"` links.
  - `components/Toast.tsx` is mounted in `AppProviders.tsx:12` yet completely unused (`dashboard/ToastContext.tsx` is used instead).
  - `components/ui/custom-cursor.tsx` duplicates `components/ui/cursor/CustomCursor.tsx`, while `CursorProvider` is not mounted in `AppProviders.tsx` (causing `useCursor()` in `hooks/use-cursor.ts:8` to throw if ever invoked).
  - `app/not-found.tsx` and `app/error/404/page.tsx` are identical duplicates.

---

## 2. Responsive Behavior & Mobile Usability

| Component & Line | Defect | Impact |
|---|---|---|
| `AppSettings.tsx:565, 647-656` | `"Save Changes"` button is inside `hidden lg:flex`; mobile drawer hides `'notifications'` and `mobileActive` doesn't update `activeSection === 'security'` checked in `handleSave`. | **Mobile users cannot save App Lock PIN or timeout settings.** |
| `LoginModal.tsx:789-791` | `overflow-y-auto` combined with `justify-center` centers tall modals vertically. | Top of modal (header/back button/inputs) clips off-screen and cannot be scrolled up on short viewports. |
| `FeatureFlags.tsx:91, 111` | Non-wrapping `flex items-center justify-between` with `gap-6`. | Horizontal overflow on `<380px` mobile screens. |
| `BackupRecovery.tsx:253, 317` | Download menu opens upward (`bottom-full mb-2`). | Clipped on the first row inside `overflow-hidden`/`overflow-y-auto` containers. |
| `WelcomePwaScreen.tsx:264` | `.modal-title` uses `white-space: nowrap`. | Overflows horizontally on `<360px` screens. |
| `ToolManagement.tsx:404-500` | Renders both desktop `<table>` and mobile card list in DOM simultaneously via CSS breakpoints. | Doubles DOM nodes & animation overhead on all devices. |
| `Home.tsx:242-245` | `sm:w-4 h-4` (missing `sm:` prefix on `h-4`). | Asymmetric icon sizing on mobile vs desktop. |

---

## 3. Loading, Error & Empty States

- **Missing Loading States:** `AuditLog.tsx`, `SecurityLog.tsx`, and `BackupRecovery.tsx` lack initial loading indicators; `BackupRecovery` flashes `"No Snapshots Yet"` before the fetch resolves.
- **Silent API Error Swallowing:**
  - `AuditLog.tsx:34-36` & `SecurityLog.tsx:60-64`: Failed `401`/`403`/`500` responses silently show `"No audit events found"` / `"System Secure"`, misleading operators.
  - `SecuritySettings.tsx:48-83`: If `token` is missing or `/auth/me` fails (`!res.ok`), `loadingLogs` stays `true` forever (infinite spinner).
  - `AddToolModal.tsx:166`, `EditToolModal.tsx:59`, `CategoryManagement.tsx:128,145`, `BackupRecovery.tsx:76`: Do not surface error toasts when `!res.ok`.
  - `SystemStatus.tsx:136,225`: `degradedCount || '—'` hides `0` degraded nodes behind `'—'`; stays `"Connecting..."` indefinitely if socket fails.
- **Missing Empty States:** `FeatureFlags.tsx` has no empty state when search matches zero flags.
- **Broken Fallback Rendering:** `Home.tsx:91-94` (`ToolLogo`) hides broken images via `style.display = 'none'` without showing an initials/icon fallback. `booting-screen/*` renders `/playstore.png` which **404s** (file does not exist in `public/`).

---

## 4. Accessibility (a11y) & Keyboard Navigation

1. **Modal Semantics Missing:** `LoginModal.tsx:606`, `AuditLog.tsx:69`, `SecurityLog.tsx:95`, `AppLockOverlay.tsx` all lack `role="dialog"`, `aria-modal="true"`, `aria-labelledby`, focus trapping, and `Escape` key handling.
2. **Non-Keyboard-Accessible Interactive Elements:**
   - `NotepadWidget.tsx:248,282,473,482`: Invalid nested `<button>` inside `<button>` (mobile) and `<div onClick>` inside `<button>` (desktop).
   - `Overview.tsx:205,593,647,670`, `SuperAdminDashboard.tsx:830`, `ToolsShowcase.tsx:100`, `DealsSection.tsx:120`, `GamesSection.tsx:81`, `MCPServerSection.tsx:76`: Clickable `<div>`s without `role="button"`, `tabIndex={0}`, or `onKeyDown` (plus nested buttons inside clickable `<div>`s).
   - `AppLockOverlay.tsx`: PIN pad has zero keyboard `keydown` support (`0-9`, `Backspace`).
   - `CustomDropdown.tsx`: Missing `aria-expanded`, `role="listbox"`, `Escape`/arrow navigation; also shares non-scoped Framer Motion `layoutId="activeOptionBg"` across multiple dropdowns in `ToolManagement.tsx`.
3. **Missing Labels:** Icon-only buttons in `LoginModal.tsx` (close/back/password-visibility), `SuperAdminDashboard.tsx:853,943,990,1123,1136`, `AuditLog.tsx`, `SecurityLog.tsx`, and `AppLockOverlay.tsx` lack `aria-label`. OTP inputs (`LoginModal.tsx:1344-1362`) lack `aria-label`; `<label>`s in `Home.tsx:675-702` lack `htmlFor`.
4. **Toggle Switches:** `FeatureFlags.tsx:119` & `AppSettings.tsx:197,378,501` lack `role="switch"` and `aria-checked`.
5. **Hidden Scrollbars (`globals.css:186-192`):** Global `::-webkit-scrollbar { display: none; }` and `scrollbar-width: none` hinder scroll affordance on desktop overflow containers.

---

## 5. Hydration & Console Error Risks

- **SSR/CSR Hydration Mismatches:**
  - `Home.tsx:493`: `Math.random()` directly inside JSX Framer Motion `transition` props.
  - `Home.tsx:1319`: `new Date().getFullYear()` directly in JSX.
  - `LoginModal.tsx:1300`: `localStorage.getItem("user_name")` read directly during render.
  - *(Note: currently masked only because `BootProvider.tsx` blocks SSR completely—once `BootProvider` is fixed to preserve SSR/FCP, these hydration mismatches will surface immediately unless fixed alongside it!)*
- **Console / Runtime Error Risks:**
  - `WorkspacePages.tsx:713,1740,2343`: `tool.description.toLowerCase()` throws `TypeError` if `description` is `null`.
  - `WorkspacePages.tsx:3085` & `CompareTools.tsx:1165`: Leftover `throw new Error('Function not implemented.')` stubs at EOF.
  - `DesktopBootingScreen.tsx:14` & `MobileBootingScreen.tsx:15`: `new AudioContext()` on mount without user gesture triggers browser autoplay warnings.
  - `Home.tsx:785,789`: `(valA / (valA + valB)) * 100` produces `NaN%` when both are `0`.
  - `LoginModal.tsx:106,474`: Unchecked `data.user.role` access.
  - `ErrorPage.tsx:33`: External `https://grainy-gradients.vercel.app/noise.svg` fails on `/error/offline`.
