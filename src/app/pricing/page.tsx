import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PricingPlans } from "@/components/PricingPlans";
import { PricingAccount } from "@/components/PricingAccount";
import { PageHeading, PageMain, SiteHeader } from "@/components/SiteHeader";
import { billingEnabled } from "@/lib/billing/accessCode";

export const metadata: Metadata = {
  title: "Pricing | SightWork",
  description:
    "Buy SightWork plans without bringing your own key: single plans, a 5-plan pack, or a monthly or yearly subscription.",
  robots: { index: false },
};

// The billing flag is read on the server at request time.
export const dynamic = "force-dynamic";

const link =
  "underline underline-offset-2 hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

/** Pricing: paid plans through Stripe Checkout. Hidden (404) until SIGHTWORK_BILLING is "on". */
export default function Pricing() {
  if (!billingEnabled()) notFound();
  return (
    <>
      <SiteHeader action={{ href: "/start", label: "Back to the app" }} />
      <PageMain width="wide">
        <PageHeading title="Pricing">
          No account and no API key needed. Pay securely with Stripe and you get
          an access code for making plans.
        </PageHeading>
        <PricingPlans />
        <PricingAccount />
        <p className="mt-8 text-sm text-ink/75">
          You can also{" "}
          <Link href="/settings" className={link}>
            bring your own Meta API key
          </Link>
          .
        </p>
      </PageMain>
    </>
  );
}
