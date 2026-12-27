import { getSupport, whatsappLink } from "@/domain/support";
import { promiseText } from "@/lib/support-time";

/** For pages without an account. Shows nothing until the owner of this installation saved a number. */
export async function SupportLine() {
  const s = await getSupport().catch(() => null), href = whatsappLink(s);
  return href ? <p className="mt-6 text-sm text-muted">Need help? <a className="inline-flex min-h-11 items-center text-fg underline underline-offset-2" href={href} target="_blank" rel="noreferrer">Message us on WhatsApp</a><br />{promiseText(s!)}</p> : null;
}
