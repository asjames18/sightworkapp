"use client";

import { useEffect, useId, useRef, useState } from "react";
import Link from "next/link";
import { checkKey, saveKey } from "@/lib/client/byokKey";
import { loadAccessCode } from "@/lib/client/accessCode";
import { OWN_KEY_GUIDE_HREF, runOptions, SETTINGS_HREF } from "@/lib/client/runAccess";

const link = "font-semibold underline underline-offset-2 hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

/**
 * The run choice: shown before filming (where="start") and on the video card (where="video") when "Make my
 * work plan" is pressed with no key, access code or tester code saved. Nothing is sent until one is chosen. The video stays on this card:
 * - "Bring your own Meta API key": paste the key right here (kept in this browser), and the plan starts on it;
 * - "Buy plans": the pricing page opens in a new tab; the access code from checkout goes in the field below
 *   (the return page also saves it in this browser).
 * `codeField` is the access-code form, which starts the run once a code is saved.
 */
export function RunAccessChoice({
  onKeySaved,
  onStoredCode,
  codeField,
  where = "video",
}: {
  onKeySaved: () => void;
  /** An access code was saved in this browser meanwhile (checkout finished in the other tab): run with it. */
  onStoredCode: () => void;
  codeField: React.ReactNode;
  /** "start": shown before filming, in place of the record and upload buttons. "video": on the video card. */
  where?: "start" | "video";
}) {
  const options = runOptions();
  const own = options.find((o) => o.key === "own-key");
  const buy = options.find((o) => o.key === "buy");
  const id = useId();
  const [draft, setDraft] = useState("");
  const [error, setError] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);
  // On the video card the choice opens after a button press, so focus moves to it; before filming it is
  // simply the page, so focus stays where the visitor is.
  useEffect(() => {
    if (where === "video") heading.current?.focus();
  }, [where]);
  // The return page after checkout (in the tab Pricing opened) saves the access code in this browser.
  // Offer it here as soon as it shows up, so the buyer doesn't have to copy it across.
  const [storedCode, setStoredCode] = useState(false);
  useEffect(() => {
    const look = () => setStoredCode(loadAccessCode() !== "");
    look();
    window.addEventListener("storage", look);
    window.addEventListener("focus", look);
    return () => {
      window.removeEventListener("storage", look);
      window.removeEventListener("focus", look);
    };
  }, []);
  return (
    <div
      role="region"
      aria-labelledby={`${id}-h`}
      data-testid={where === "start" ? "start-gate" : "run-choice"}
      className={
        where === "start"
          ? "surface-card mt-6 overflow-hidden"
          : "mt-3 rounded-xl bg-amber-50 p-3 text-amber-950"
      }
    >
      {where === "start" ? (
        <div className="border-b border-ink/10 bg-ink px-4 py-4 text-white sm:px-5">
          <p className="text-xs font-semibold uppercase tracking-[0.14em] text-white/70">Your first step</p>
          <h2 id={`${id}-h`} className="mt-1 text-xl font-extrabold tracking-tight text-white sm:text-2xl">
            Choose how to make your plan
          </h2>
          <p className="mt-1 max-w-lg text-sm leading-relaxed text-white/75">
            Every plan from your own video uses a paid access code or your own Meta key. The example plans below stay free to open.
          </p>
        </div>
      ) : (
        <>
          <h2 id={`${id}-h`} ref={heading} tabIndex={-1} className="text-base font-extrabold outline-none">
            How do you want to make this plan?
          </h2>
          <p className="mt-0.5 text-sm">Your video is kept here. Nothing is sent until you pick one.</p>
        </>
      )}

      <div className={where === "start" ? "grid gap-4 p-4 sm:p-5 md:grid-cols-2" : "mt-3 grid gap-3"}>
        {own && (
          <form
            className="flex flex-col rounded-2xl border border-ink/10 bg-paper/60 p-4"
            data-testid="run-choice-own-key"
            onSubmit={(e) => {
              e.preventDefault();
              const c = checkKey(draft);
              if (!c.ok) return setError(c.reason);
              if (!saveKey(c.key)) return setError("This browser wouldn't keep the key. Private browsing or strict settings can block it.");
              setDraft("");
              setError("");
              onKeySaved();
            }}
          >
            <div className="flex items-start gap-3">
              <span aria-hidden="true" className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-accent-dark text-sm font-bold text-white">
                1
              </span>
              <div>
                <p className="text-lg font-bold leading-tight">{own.label}</p>
                <p className="mt-1 text-sm leading-relaxed text-ink/75">{own.detail}</p>
              </div>
            </div>
            <label htmlFor={`${id}-key`} className="mt-4 block text-sm font-semibold">
              Your Meta API key
            </label>
            <input
              id={`${id}-key`}
              type="password"
              autoComplete="off"
              spellCheck={false}
              value={draft}
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? `${id}-key-error` : undefined}
              onChange={(e) => {
                setDraft(e.target.value);
                setError("");
              }}
              className="field-base mt-1 w-full"
            />
            <button type="submit" className="btn-primary mt-2 w-full text-sm">
              {where === "start" ? "Save key" : "Save key and make my plan"}
            </button>
            {error && (
              <p id={`${id}-key-error`} role="alert" className="mt-2 text-sm text-red-800">
                {error}
              </p>
            )}
            <p className="mt-3 text-xs leading-relaxed text-ink/70">
              <Link href={OWN_KEY_GUIDE_HREF} target="_blank" rel="noopener" className={link}>
                How to get a key
              </Link>{" "}
              · Change or forget it any time in{" "}
              <Link href={SETTINGS_HREF} target="_blank" rel="noopener" className={link}>
                Settings
              </Link>
              .
            </p>
          </form>
        )}

        {buy && (
          <div className="flex flex-col rounded-2xl border border-ink/10 bg-paper/60 p-4" data-testid="run-choice-buy">
            <div className="flex items-start gap-3">
              <span aria-hidden="true" className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-accent-dark text-sm font-bold text-white">
                2
              </span>
              <div>
                <p className="text-lg font-bold leading-tight">{buy.label}</p>
                <p className="mt-1 text-sm leading-relaxed text-ink/75">{buy.detail}</p>
              </div>
            </div>
            <Link href={buy.href} target="_blank" rel="noopener" className="btn-primary mt-4 w-full text-sm" data-testid="run-choice-pricing">
              See plans and prices (opens a new tab)
            </Link>
            {storedCode && (
              <button type="button" onClick={onStoredCode} className="btn-primary mt-3 w-full text-sm" data-testid="run-choice-stored-code">
                {where === "start" ? "Use the code from your purchase" : "Make my plan with the code from your purchase"}
              </button>
            )}
            <div className="mt-4 border-t border-ink/10 pt-3">
              <p className="text-sm font-semibold">Already have an access code?</p>
              {codeField}
            </div>
          </div>
        )}

        {!buy && codeField}
      </div>
    </div>
  );
}
