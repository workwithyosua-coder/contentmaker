import { connection } from "next/server";
import type { ReactNode } from "react";
import { affiliateEnabled } from "@/lib/flags";

/**
 * Shows its children only while the Affiliate flag is on, read at request time. A page's static shell is prerendered
 * at build time, so ENABLE_AFFILIATE read there would be the build's value (off) and the page would not match its
 * own HTML when the server has the flag on. Render it inside <Suspense fallback={null}>.
 */
export async function AffiliateGate({ children }: { children: ReactNode }) {
  await connection();
  return affiliateEnabled() ? children : null;
}
