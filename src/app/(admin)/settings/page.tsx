import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { PageHeader } from "@/components/admin/page-header";
import { SettingsForm } from "@/components/admin/settings-form";
import { requireSession } from "@/lib/auth";
import { isShopManager } from "@/lib/members";
import { isDemoMode, usesPostgres } from "@/lib/config";

export const metadata: Metadata = { title: "Podešavanja" };

export default async function SettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string }>;
}) {
  const session = await requireSession();
  if (!isShopManager(session.role)) redirect("/dashboard");
  const { tab } = await searchParams;
  return (
    <div>
      <PageHeader
        title="Podešavanja"
        description="Podaci se prikazuju kupcima i na potvrdi."
      />
      <SettingsForm
        organization={{ ...session.organization, efakturaApiKey: "" }}
        initialTab={tab === "izgled" || tab === "prodaja" ? tab : "podaci"}
      />
      {usesPostgres() ? (
        <p className="mt-8 max-w-2xl text-sm text-muted-foreground">
          Nalozi, katalog i porudžbine su u PostgreSQL bazi. Server se pokreće naredbom npm run db.
        </p>
      ) : isDemoMode() ? (
        <p className="mt-8 max-w-2xl text-sm text-muted-foreground">
          Demo režim čuva nalog, katalog i porudžbine u lokalnom fajlu .data/demo-db.json. Pokrenite npm run db da ih prebacite u PostgreSQL.
        </p>
      ) : null}
    </div>
  );
}
