import Link from "next/link";

export type PageWidth = "reading" | "wide";

const WIDTH: Record<PageWidth, string> = {
  reading: "max-w-3xl",
  wide: "max-w-5xl",
};

const focus =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

/** Shared brand link used by the content pages and the task flow. */
export function BrandLink({ href = "/", className = "" }: { href?: string; className?: string }) {
  return (
    <Link
      href={href}
      className={`-mx-2 flex min-h-11 items-center rounded-lg px-2 text-xl font-extrabold tracking-tight ${focus} ${className}`}
    >
      Sight<span className="text-accent">Work</span>
    </Link>
  );
}

/**
 * The quiet header used on content pages. The landing, task flow and plan keep their own action sets,
 * but share the same brand treatment, height and focus style.
 */
export function SiteHeader({
  action,
  width = "wide",
}: {
  action?: { href: string; label: string };
  width?: PageWidth;
}) {
  return (
    <header className="border-b border-ink/10 pt-[env(safe-area-inset-top)]">
      <div className={`mx-auto flex min-h-14 w-full items-center justify-between gap-3 px-4 sm:px-6 ${WIDTH[width]}`}>
        <BrandLink />
        {action ? (
          <Link href={action.href} className="btn-secondary text-sm">
            {action.label}
          </Link>
        ) : null}
      </div>
    </header>
  );
}

/** Shared main column and page heading for content pages. */
export function PageMain({
  width = "reading",
  children,
}: {
  width?: PageWidth;
  children: React.ReactNode;
}) {
  return (
    <main
      id="main-content"
      tabIndex={-1}
      className={`outline-none mx-auto w-full px-4 pb-16 pt-10 sm:px-6 ${WIDTH[width]}`}
    >
      {children}
    </main>
  );
}

export function PageHeading({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <>
      <h1 className="text-3xl font-extrabold tracking-tight sm:text-4xl">{title}</h1>
      {children ? <div className="mt-3 max-w-2xl text-base leading-relaxed text-ink/75">{children}</div> : null}
    </>
  );
}
