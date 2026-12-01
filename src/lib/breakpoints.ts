// Mirrors Tailwind's default `sm` breakpoint. Single source of truth for any
// JS-side logic (matchMedia, layout math) that needs to stay in sync with it —
// update here rather than re-typing 640 at each call site.
export const MOBILE_BREAKPOINT_PX = 640;
