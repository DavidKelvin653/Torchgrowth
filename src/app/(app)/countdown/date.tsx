"use client";
import { Button } from "@/components/ui";
import { ErrorText, Form, useReady } from "@/components/client";
import { usePath } from "../path/op";

export function LaunchDate({ path, on, min }: { path: string; on: string | null; min: string }) {
  const { op, busy, error } = usePath(), ready = useReady();
  return <Form inert={!ready} className="max-w-3xl" onSubmit={(e) => { e.preventDefault(); void op("launch", { path, on: String(new FormData(e.currentTarget).get("on")) }); }}><label className="label" htmlFor="on">When do you want to launch?</label><div className="flex flex-wrap gap-2"><input id="on" name="on" type="date" required min={min} defaultValue={on ?? ""} className="input max-w-52" /><Button variant="primary" disabled={busy}>{on ? "Change the day" : "Make the plan"}</Button>{on && <Button type="button" disabled={busy} onClick={() => void op("launch", { path, on: null })}>Remove it</Button>}</div><ErrorText error={error} /></Form>;
}
