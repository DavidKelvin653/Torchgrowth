import Link from "next/link";
import { requireWs } from "@/lib/page";
import { accountChoiceLabels } from "@/domain/connections";
import { Card, CardTitle, Empty, PageHeader } from "@/components/ui";
import { ChooseAccount } from "./choose";

export const metadata = { title: "Choose an account" };

export default async function SelectAccountPage({ searchParams }: { searchParams: Promise<{ id?: string }> }) {
  const { user } = await requireWs();
  const id = (await searchParams).id ?? "";
  const choice = /^[0-9a-f-]{36}$/.test(id) ? await accountChoiceLabels(user.id, id) : null;
  return (
    <>
      <PageHeader title="Choose an account" subtitle="Your login gives access to several accounts. Pick the one Torch Growth should publish to; you can connect others later." />
      <Card className="max-w-xl">
        {choice ? (<><CardTitle title={choice.provider === "facebook" ? "Facebook Pages you manage" : "Accounts"} /><ChooseAccount choiceId={id} options={choice.labels} /></>)
          : <Empty title="This selection has expired">Selections are valid for 15 minutes and can be used once. <Link href="/connections" className="text-ember underline">Connect again</Link>.</Empty>}
      </Card>
    </>
  );
}
