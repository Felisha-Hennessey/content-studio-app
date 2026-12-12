/** The studio's looks. Colors and fonts live in src/app/themes.css, one block per look. To add a look: copy a block there, give it a new id, and add it here. */
export const LOOKS = [
  { id: "pop", name: "Gallery Pop", note: "Bright white, candy-colored labels", swatches: ["#17110D", "#3B2418", "#C49A5A", "#FF7A66", "#1FA59A", "#FFD166"] },
  { id: "signature", name: "Signature Cream", note: "Cream, espresso, black and gold", swatches: ["#17110D", "#3B2418", "#C49A5A", "#F3EADC", "#9DB59A", "#B9A8D6"] },
  { id: "cafe", name: "Espresso Café", note: "Espresso header, gold buttons, pastels", swatches: ["#3B2418", "#C49A5A", "#F6EFE4", "#F4D6CF", "#D6EBDD", "#D5E4F2"] },
] as const;
export type LookId = (typeof LOOKS)[number]["id"];
export const DEFAULT_LOOK: LookId = "pop";
export const isLook = (x: unknown): x is LookId => LOOKS.some((l) => l.id === x);
export const LOOK_KEY = "studio-look";

/** Show a look now and remember it on this device. */
export function applyLook(id: LookId) {
  document.documentElement.dataset.look = id;
  try { localStorage.setItem(LOOK_KEY, id); } catch {}
  const bar = getComputedStyle(document.documentElement).getPropertyValue("--top-bg").trim();
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", bar || "#ffffff");
}
