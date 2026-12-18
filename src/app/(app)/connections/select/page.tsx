import Link from "next/link";
import { requireWs } from "@/lib/page";
import { accountChoiceLabels } from "@/domain/connections";
import { Card, CardTitle, Empty, PageHeader } from "@/components/ui";
import { ChooseAccounts } from "./choose";

export const metadata = { title: "Choose accounts" };

export default async function SelectAccountPage({ searchParams }: { searchParams: Promise<{ id?: string }> }) {
  const { user, ws } = await requireWs();
  const id = (await searchParams).id ?? "";
  const choice = /^[0-9a-f-]{36}$/.test(id) ? await accountChoiceLabels(user.id, id) : null;
  const meta = choice?.provider === "facebook";
  return (
    <>
      <PageHeader title="Choose accounts" subtitle={meta ? `Meta shared these with Torch Growth. Select the Facebook Pages and Instagram professional accounts the “${ws.name}” brand should use. Nothing is posted when you connect.` : "Your login gives access to several accounts. Pick the one Torch Growth should publish to; you can connect others later."} />
      <Card className="max-w-2xl">
        {choice ? (<>
          <CardTitle title={meta ? "Authorised by Meta" : "Accounts"} subtitle="Each account you select still needs your confirmation before anything can be published." />
          {choice.meta && choice.meta.missing.length > 0 && (
            <p role="note" className="mb-3 rounded-[12px] border border-warn/40 bg-warn/10 p-3 text-sm">Not granted in Meta&apos;s dialog: <b>{choice.meta.missing.join(", ")}</b>. Features that need them stay off; connect again to grant them.</p>
          )}
          <ChooseAccounts choiceId={id} options={choice.items} multi={meta} />
        </>) : <Empty title="This selection has expired">Selections are valid for 15 minutes and can be used once. <Link href="/connections" className="text-ember underline">Connect again</Link>.</Empty>}
      </Card>
    </>
  );
}
