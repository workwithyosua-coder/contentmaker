// Prop cost control (pure, no server-only, so the unit tests cover it directly). Custom props are the image model's
// whole bill, so an episode gets at most MAX_EPISODE_PROPS of them, and a prop that was already generated (its cut-out
// PNG is in the custom-assets bucket) is reused instead of sent to gemini-nano-banana-2.1 again:
//   Regenerate   the slot's done props survive as handoff.reuseProps; a new script asking for the same slug gets the
//                stored name back, so its beats point at the existing PNG
//   Retry        a pending prop whose PNG already arrived (the worker stopped before prop-finish) is marked done
import { episodePropName, MAX_EPISODE_PROPS } from "./showBible";

export { MAX_EPISODE_PROPS };

/** The fields of a stored prop (scheduler-server.ts FreshProp) that reuse needs. */
export type StoredProp = { slug: string; name: string; prompt: string; status: "pending" | "done" | "failed"; error?: string };

/** slug → stored name of the props that are done AND whose PNG is in the bucket (`available`: its props/ file names). */
export function reusableProps(props: readonly StoredProp[], available: Iterable<string>): Map<string, string> {
  const files = new Set(available);
  const out = new Map<string, string>();
  for (const p of props) if (p.status === "done" && !out.has(p.slug) && files.has(`${p.name}.png`)) out.set(p.slug, p.name);
  return out;
}

/** The stored name for each spec slug: an earlier generated prop with the same slug, else a fresh per-episode name. */
export function propNamesFor(specs: readonly { slug: string }[], episodeId: string, reuse: ReadonlyMap<string, string>): Record<string, string> {
  return Object.fromEntries(specs.map((p) => [p.slug, reuse.get(p.slug) ?? episodePropName(p.slug, episodeId)]));
}

/** The episode's props for the handoff (at most MAX_EPISODE_PROPS): reused ones done, the rest pending for the worker. */
export function freshPropsFor(specs: readonly { slug: string; prompt: string }[], names: Record<string, string>, reuse: ReadonlyMap<string, string>): StoredProp[] {
  return specs.slice(0, MAX_EPISODE_PROPS).map((x) => ({ slug: x.slug, name: names[x.slug], prompt: x.prompt, status: reuse.get(x.slug) === names[x.slug] ? "done" : "pending" }));
}

/** What Regenerate keeps of a slot's handoff: only its generated (done) props, for the next script to reuse. */
export function handoffAfterRegenerate(handoff: { props?: StoredProp[]; reuseProps?: StoredProp[] } | null | undefined): { reuseProps: StoredProp[] } | null {
  const seen = new Set<string>();
  const keep = [...(handoff?.props ?? []), ...(handoff?.reuseProps ?? [])].filter((p) => p.status === "done" && !seen.has(p.slug) && seen.add(p.slug));
  return keep.length ? { reuseProps: keep } : null;
}

/** Pending props whose PNG is already in the bucket: generated on an earlier run, so never sent to the image model again. */
export function alreadyGenerated(props: readonly StoredProp[], available: Iterable<string>): string[] {
  const files = new Set(available);
  return props.filter((p) => p.status === "pending" && files.has(`${p.name}.png`)).map((p) => p.name);
}
