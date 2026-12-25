import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ByokKeyForm } from "@/components/ByokKeyForm";
import { PageHeading, PageMain, SiteHeader } from "@/components/SiteHeader";
import { byokEnabled } from "@/lib/client/byokKey";

export const metadata: Metadata = {
  title: "Settings | SightWork",
  description: "Bring your own Meta API key, kept only in your browser.",
  robots: { index: false },
};

const link = "underline underline-offset-2 hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

/** Settings: bring your own Meta API key. Hidden (404) until NEXT_PUBLIC_SIGHTWORK_BYOK is "on". */
export default function Settings() {
  if (!byokEnabled()) notFound();
  return (
    <>
      <SiteHeader action={{ href: "/start", label: "Back to the app" }} width="reading" />
      <PageMain width="reading">
        <PageHeading title="Settings" />

        <section aria-labelledby="byok-heading" className="mt-8">
          <h2 id="byok-heading" className="text-xl font-extrabold">
            Bring your own Meta API key
          </h2>
          <p className="mt-2 text-base text-ink/75">
            Add a Meta API key to run plans in this browser.
          </p>
          <p className="mt-3 text-base">
            <Link href="/help/own-key" className={`${link} font-semibold text-accent-dark`} data-testid="own-key-guide-link">
              New to this? Read the step-by-step guide
            </Link>
          </p>
          <ul className="mt-4 list-disc space-y-1 pl-5 text-sm text-ink/75">
            <li>Your key is saved only in this browser on this device.</li>
            <li>It is never sent to SightWork&apos;s servers. Your browser sends it straight to Meta, and only when you make a plan.</li>
            <li>Anyone who can use this browser profile can use the key, so forget it on shared computers.</li>
            <li>You can remove it here any time, or revoke it in Meta&apos;s dashboard.</li>
          </ul>
          <div className="mt-6">
            <ByokKeyForm />
          </div>
        </section>
      </PageMain>
    </>
  );
}
