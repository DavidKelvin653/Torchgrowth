# Plans and billing

Off by default. Nothing here charges anyone until the installation owner adds a plan and presses "Start billing" (`/plan`). Tested only against a **simulated** Paystack; no real payment has been made.

**The rule everything follows:** a month or year is an ordinary invoice in the owner's own brand. Only an invoice that is fully paid there gives time, exactly once, and a full refund takes it back. There is no second record of money. No agent has a tool for prices, discounts, free use or charges.

| Part | Where |
| --- | --- |
| Plans, choices, codes, free of charge, automatic payments, what stops when a plan ends | `src/domain/plans.ts`, migrations 038 and 040 |
| Limits and features | `src/domain/plan-limits.ts` |
| Recurring revenue, unpaid invoices, churn, renewals, history | `src/domain/plan-report.ts` |
| The charge itself | `chargeSaved` in `src/payments/payments.ts` |

**Plans.** Each has a price for a month, a year or both, what it includes, and limits (people, items, invoices a month, websites, storage). A business keeps the price it was shown until it chooses again. A change by the business starts when its paid time ends; the owner can move a business at once. Features and limits change for everyone on a plan.

**Limits stop only new things that people add.** Nothing that exists is removed, orders already taken can always be invoiced, and agents keep every ability. Brands that did not join by a link, and every brand while billing is off, have no plan limits.

**Free time, extra days, discounts.** Free days at the start (0 to 90) and extra days to pay before new work stops (0 to 60) are settings. Codes take 1 to 90 percent off a number of payments, once for each business, and can be tied to a plan, to monthly or yearly, to a number of uses and to a last day. The owner can also give one business free days, a discount, or use free of charge. A cancelled invoice gives its discounted turn back.

**After the plan ends** new work is refused with `PLAN_ENDED`. Reading, the full download, open orders, recording money, answering customers, turning things off and deleting always work (`worksAfterPlan`). Customer messages and payments keep arriving.

## Automatic payments

All of these must be true for every single charge:
1. Billing is on, and "Offer automatic card payments" is on (off by default).
2. `ALLOW_LIVE_CHARGES=true` on the server (false by default).
3. A person ticked an empty box with the exact amount, how often, and how to stop. The words are stored; if the price or plan changed since the page opened, nothing starts.
4. The card came from the payment that this person made after agreeing, Paystack confirmed it, and Paystack says the card can be used again. Bank transfer and USSD cannot, so they stay manual.
5. The invoice is not more than was agreed, a notice appeared in Torch at least a day before, no payment for the invoice is open or unclear, and the emergency stop is off.

The card is Paystack's authorization code, encrypted; card numbers never reach Torch. Stopping works at once and erases it. Changing plan, stopping the plan, use free of charge, an expired card, or three refusals also end the agreement.

**Never twice.** The payment row exists before Paystack is asked. The database allows one open automatic payment for an invoice. Paystack's answer to the charge is not used: `checkPayment` reads what really happened, and applies it once under the invoice's lock. An unclear answer is checked and never sent again, and the invoice's pay page is closed until it is clear. Repeated Paystack messages change nothing. If money still arrives twice, the second payment goes to "needs your review".

## Before the first real payment
- Paystack must enable card charging by authorization (`charge_authorization`) for the business; check its current terms and the rules for telling customers before a repeated charge.
- Do one real payment, one real automatic charge and one real refund of a small amount, with the owner's approval.
- A person who knows consumer and tax rules should read the consent text, the prices and the invoice.

## Known limits
- The notice before a charge appears inside Torch only; no email is sent yet.
- No part refund or credit when someone changes plan in the middle of paid time.
- Prices do not add tax.
- Deleting a business deletes its billing time, so it leaves the churn number. Its invoices stay with the owner.
