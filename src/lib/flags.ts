// Feature flags from the environment, off unless set to "true" (or 1 / on / yes). No secret: plain on/off switches.
//   NEXT_PUBLIC_ENABLE_AFFILIATE  inlined into the browser bundle at build time (needs a redeploy to change)
//   ENABLE_AFFILIATE              read by the server at request time
// Either one on turns the Affiliate UI on: the Product Bank on Schedule, the Affiliate Debate slot format and the
// Create page card, and Affiliate Conversions on /insights. Off (the default), they're hidden; the tables, API routes
// and an already-linked episode's Affiliate Hand-Off stay as they are, so flipping it back on is one variable.
const on = (v: string | undefined) => /^(1|true|on|yes)$/i.test(String(v ?? "").trim());

export function affiliateEnabled(): boolean {
  return on(process.env.NEXT_PUBLIC_ENABLE_AFFILIATE) || on(process.env.ENABLE_AFFILIATE);
}
