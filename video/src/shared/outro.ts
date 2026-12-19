/** The outro's one handle: written exactly like this on screen, once (under the FOLLOW + pill). */
export const OUTRO_HANDLE = "@uco.ocu";
/**
 * A custom CTA stamp that only repeats what the outro already shows ("FOLLOW +", "FOLLOW @UCO.OCU", "@uco.ocu"):
 * left out, so the end card never stacks a second, differently written handle over the pill and the handle under it.
 */
export function repeatsOutro(text: string): boolean {
  const t = text.trim();
  return /^follow\s*\+?$/i.test(t) || /^(follow\s+)?@?uco[.\s]*ocu\s*\+?$/i.test(t);
}
