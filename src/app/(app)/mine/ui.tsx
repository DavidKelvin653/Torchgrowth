"use client";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui";
import { ErrorText, Form } from "@/components/client";
import { useDraft } from "@/components/drafts";
import { useOrders } from "../orders/ui";

export function Idea({ id }: { id: string }) {
  const { op, busy, error } = useOrders("/api/mine"), { value: body, set: setBody, reset } = useDraft(`idea:${id}`, "");
  return <Form className="mt-3" onSubmit={(e) => { e.preventDefault(); void op("idea", { id, body }).then((r) => { if (r) reset(); }); }}><label className="label" htmlFor="idea">What could we post?</label><textarea id="idea" className="input !min-h-24" required maxLength={1500} value={body} onChange={(e) => setBody(e.target.value)} /><Button className="mt-2" disabled={busy || !body.trim()}>Send idea</Button><ErrorText error={error} /></Form>;
}
export function MyReply({ id }: { id: string }) {
  const { op, busy, error } = useOrders("/api/mine"), { value: body, set: setBody, reset } = useDraft(`chat:${id}`, "");
  return <Form className="mt-4 grid gap-2" onSubmit={(e) => { e.preventDefault(); void op("reply", { id, body }).then((r) => { if (r) reset(); }); }}><label className="label !mb-0">Reply<textarea required rows={3} maxLength={4000} className="input mt-1.5" value={body} onChange={(e) => setBody(e.target.value)} /></label><div><Button variant="primary" disabled={busy || !body.trim()}>Send reply</Button></div><ErrorText error={error} /></Form>;
}
export function MyActions({ id, closed }: { id: string; closed: boolean }) {
  const { op, busy, error } = useOrders("/api/mine"), router = useRouter();
  return <div className="flex flex-wrap gap-2"><Button size="sm" disabled={busy} onClick={() => void op("status", { id, status: closed ? "open" : "closed" })}>{closed ? "Open again" : "Mark as done"}</Button>
    <Button size="sm" disabled={busy} onClick={() => { const reason = prompt("Why should the owner take this chat? You will no longer see it."); if (reason) void op("back", { id, reason }, false).then((r) => { if (r) { router.replace("/mine"); router.refresh(); } }); }}>Give to the owner</Button><ErrorText error={error} /></div>;
}
