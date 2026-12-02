"use client";

import { useEffect, useId, useRef, useState, useTransition } from "react";
import type { StepResult } from "@/app/create/actions";
import { CopyPinnedComment } from "@/components/affiliate/handoff-card";
import { Status } from "@/components/episode-ui";
import { CAPTION_LIMITS } from "@/lib/publish/manualCaptions";

// The episode page's TikTok hand-off. TikTok's API doesn't let a personal studio app post, so TikTok is never a
// "Post now" target: the caption (with its search keywords and hashtags) is edited and saved here, then the MP4 is
// downloaded and posted in the TikTok app, and the pinned comment copied after.

export function TikTokHandOff({
  caption,
  pinnedComment,
  downloadUrl,
  save,
}: {
  caption: string;
  pinnedComment: string | null;
  /** a signed download link for the latest video, or null before the first render */
  downloadUrl: string | null;
  save: (text: string) => Promise<StepResult>;
}) {
  const id = useId();
  const limit = CAPTION_LIMITS.tiktok.text;
  const [text, setText] = useState(caption);
  const [savedText, setSavedText] = useState(caption);
  const [saveState, setSaveState] = useState<StepResult>(null);
  const [saving, startSave] = useTransition();
  const [copy, setCopy] = useState<"idle" | "copied" | "failed">("idle");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);
  const dirty = text.trim() !== savedText.trim();
  const blank = !text.trim();
  const copyCaption = async () => {
    try {
      await navigator.clipboard.writeText(text.trim());
      setCopy("copied");
    } catch {
      setCopy("failed");
    }
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopy("idle"), 2500);
  };
  return (
    <section className="min-w-0 space-y-3 rounded-control border border-border p-3" aria-labelledby={`${id}-h`} data-tiktok-handoff>
      <div>
        <h3 id={`${id}-h`} className="text-sm font-semibold">
          TikTok hand-off
        </h3>
        <p className="text-xs text-muted">TikTok doesn&apos;t let this app post for you. Download the MP4, copy the caption, post it in the TikTok app, then pin the comment.</p>
      </div>
      <div>
        <label htmlFor={`${id}-caption`} className="block text-xs font-semibold">
          TikTok caption and hashtags
        </label>
        <textarea
          id={`${id}-caption`}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setSaveState(null);
          }}
          rows={5}
          maxLength={limit}
          aria-invalid={blank}
          aria-describedby={`${id}-count${blank ? ` ${id}-blank` : ""}`}
          className="field mt-1 w-full min-w-0 text-sm"
          data-tiktok-caption
        />
        <div className="mt-1 flex flex-wrap items-start justify-between gap-x-3 text-xs">
          {blank ? (
            <p id={`${id}-blank`} style={{ color: "var(--bad)" }}>
              The caption is empty: write one before copying it.
            </p>
          ) : (
            <span />
          )}
          <span id={`${id}-count`} className="text-muted tabular-nums">
            {text.length.toLocaleString("en-US")} / {limit.toLocaleString("en-US")}
          </span>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {downloadUrl && (
          <a href={downloadUrl} className="btn btn-secondary" data-tiktok-download>
            Download MP4
          </a>
        )}
        <button type="button" className="btn btn-secondary" disabled={blank} onClick={copyCaption} data-tiktok-copy-caption>
          {copy === "copied" ? "Copied" : "Copy caption"}
        </button>
        <button
          type="button"
          className="btn btn-outline"
          disabled={!dirty || blank || saving}
          aria-busy={saving}
          onClick={() =>
            startSave(async () => {
              const r = (await save(text.trim()).catch(() => null)) ?? { ok: false, message: "The caption wasn't saved (no answer from the server). Try again." };
              setSaveState(r);
              if (r?.ok) setSavedText(text.trim());
            })
          }
          data-tiktok-save
        >
          {saving ? "Saving..." : "Save caption"}
        </button>
      </div>
      {!downloadUrl && <p className="text-xs text-muted">Render the video first to download it.</p>}
      <div aria-live="polite" className="text-sm" data-tiktok-copy-status>
        {copy === "copied" ? <p style={{ color: "var(--win)" }}>Caption copied.</p> : copy === "failed" ? <p style={{ color: "var(--bad)" }}>Copy blocked by the browser: select the caption above instead.</p> : null}
        <Status state={saveState} />
      </div>
      {pinnedComment && (
        <div className="space-y-2" data-tiktok-pinned>
          <h4 className="text-xs font-semibold">Pinned comment</h4>
          <pre className="whitespace-pre-wrap break-words rounded-control border border-border bg-surface-2 p-3 text-sm">{pinnedComment}</pre>
          <CopyPinnedComment text={pinnedComment} />
        </div>
      )}
    </section>
  );
}
