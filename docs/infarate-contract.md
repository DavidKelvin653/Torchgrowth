# Torch and Infarate: proposed API contract, version 1

Status: **proposed by Torch, tested against a simulated Infarate only.** Nobody at Infarate has confirmed it and no live Infarate was seen. Client: `src/partners/infarate.ts`.

Infarate is an optional client. Torch works the same without it. The two share no database. Infarate keeps its provider list, decisions, attribution and payouts; Torch does the partnership work and offers checked partners.

## Rules
- HTTPS, JSON, `Authorization: Bearer <key>`. One key for each brand, stored encrypted, never shown again, not exported.
- Infarate names the mode (`test` or `live`) and permissions of a key. Torch never records test numbers as results.
- Amounts are whole numbers in the smallest unit of the currency (kobo, cents).
- `401` and `403`: key refused. Other `4xx`: a clear no. `5xx`, `408`, `425`, `429`, a cut connection or another form of answer: unclear. Torch asks about an unclear offer and never sends it again by itself.
- Redirects are not followed. Answers over 1 MB are refused.

## Calls (all under `/v1`)
| Call | Permission | Answer |
|---|---|---|
| `GET /account` | any key | `{name, mode, permissions[]}` |
| `GET /providers?search=&limit=50` | `providers:read` | `{providers: [{id, name, kind?, website?, countries[], terms?}]}` |
| `POST /candidates` with `Idempotency-Key` equal to `reference` | `candidates:write` | `{reference, id, status, note?}` |
| `GET /candidates/{reference}` | `candidates:write` | the same, or `404` if it never arrived |
| `GET /results?month=YYYY-MM` | `results:read` | `{month, results: [{reference, currency, orders, sales_minor, earned_minor}]}` |

`status` is `received`, `accepted` or `declined`. The same `Idempotency-Key` must never make a second candidate.

A candidate is `{reference, name, kind, website, terms: [{term, answer, detail, quote, source}], evidence: [{url, title}]}`. It holds public pages and recorded terms only: no contact person, no customer and nothing from the brand's profile. `quote` is filled only for words from a public page; the words of an agreement are never sent, only the short answer that the person sees and approves.

## Before an offer
All nine questions need an answer: API access, sub-affiliates, third-party apps, showing the catalogue elsewhere, counting sales for each developer, commission, countries, delivery, payouts. A "no" is allowed, and is shown before the approval. A person approves the exact partner, answers, account and mode.

## Needed from Infarate
Confirmation or changes to this contract, a test account and key, how a key is withdrawn, limits on calls, and who may see a candidate.
