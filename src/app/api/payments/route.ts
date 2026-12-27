import { z } from "zod";
import { addBill, changeBill, payBill, removeBill, stopRepeat } from "@/payments/bills";
import { authed, limit, wsOf } from "@/lib/api";
import { AppError } from "@/lib/errors";
import { q1 } from "@/lib/db";
import { refuseIfOrder } from "@/orders/orders";
import { hideItem } from "@/domain/money-finder";
import { cancelDoc, createDoc, invoiceFromQuote, saveDoc, setDisputed } from "@/payments/invoices";
import { checkPayment, decideReview, recordManual, recordManualRefund, voidManual } from "@/payments/payments";
import { addExpense, removeExpense, saveSettings } from "@/payments/records";
import { decidePromise, remind, sendDoc } from "@/payments/reminders";

export const POST = authed(async ({ req, user }) => {
  const ws = await wsOf(req, user);
  await limit(user, "payments", 300, 3600);
  const { op, ...b } = ((await req.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  const actor = `user:${user.id}`, id = () => z.string().uuid().parse(b.id);
  switch (op) {
    case "doc.create": return createDoc(ws.id, actor, b.doc);
    case "doc.save": await refuseIfOrder(ws.id, id()); return saveDoc(ws.id, actor, id(), b.content);
    case "doc.send": return sendDoc(ws.id, user.id, id(), z.boolean().parse(b.message));
    case "doc.cancel": return cancelDoc(ws.id, actor, id());
    case "doc.dispute": return setDisputed(ws.id, actor, id(), z.boolean().parse(b.on));
    case "quote.invoice": await refuseIfOrder(ws.id, id()); return invoiceFromQuote(ws.id, actor, id());
    case "remind": return remind(ws.id, id(), "manual", new Intl.DateTimeFormat("en-CA", { timeZone: ws.timezone }).format(new Date()));
    // The name on a payment recorded by hand is the signed-in person's own account, never typed in.
    case "payment.record": return recordManual(ws.id, { id: user.id, name: user.email }, b.payment);
    case "payment.refund": return recordManualRefund(ws.id, user.id, id(), z.number().int().parse(b.amount));
    case "payment.void": return voidManual(ws.id, user.id, id(), z.string().parse(b.reason));
    case "payment.check": {
      if (!(await q1(`SELECT 1 FROM payments WHERE workspace_id=$1 AND id=$2`, [ws.id, id()]))) throw new AppError("NOT_FOUND", "Payment not found", 404);
      return { status: await checkPayment(id()) };
    }
    case "payment.review": return decideReview(ws.id, user.id, b.review);
    case "promise.decide": return decidePromise(ws.id, user.id, id(), b.answer);
    case "expense.add": return addExpense(ws.id, user.id, b.expense);
    case "expense.remove": return removeExpense(ws.id, user.id, id());
    case "bill.add": return addBill(ws.id, user.id, b.bill);
    case "bill.pay": return payBill(ws.id, user.id, b.payment);
    case "bill.change": return changeBill(ws.id, user.id, id(), b.amount);
    case "bill.remove": return removeBill(ws.id, user.id, id());
    case "bill.stop": return stopRepeat(ws.id, user.id, id());
    case "finder.hide": return hideItem(ws.id, user.id, z.string().min(3).max(200).parse(b.key), z.number().int().min(1).max(30).parse(b.days));
    case "settings": return saveSettings(ws.id, user.id, b.settings);
    default: throw new AppError("UNKNOWN_OP", "Unknown operation", 400);
  }
});
