# Help and support

## The guide
`src/lib/help.ts` holds every article; `/help` shows them, first those about the page the person came from. Search uses words, not AI, so it costs nothing and works without a provider. The Commander uses the same text through the tool `help_guide`.
- **Bold** is the exact text of a button, tab or field. `tests/unit/help.test.ts` looks each one up in the app and fails when it is gone. Renamed a button? Correct the guide in the same change.
- A new feature gets an article, or a step in one. Write nothing Torch does not do.
- `staff: true` marks articles for someone who sees only their own customers. They see no others.

## Asking a person
- The owner of the installation saves a WhatsApp number, opening hours and an answer time on `/help/desk` (`system_settings`, key `support`). Until then no number and no answer time is shown anywhere.
- The number appears on `/help` and, for people who cannot sign in, on the sign-in, sign-up and new-password pages. The WhatsApp text holds the business name and page name only. The person sends it.
- Questions inside Torch need no WhatsApp: `support_questions`, `support_messages`, `src/domain/support.ts`. Every role may ask, also after a plan ended.
- Only the person who asked and the owner of the installation can read a question. Other people of the same business cannot. Notices never say what was asked or by whom.
- The desk shows what was written, the email, the business name and the page name. Never add a business's customers, money or chats to it, and never the rest of an address.
- "Answer by" counts open hours only (`src/lib/support-time.ts`). Writing again does not move it. `support_tick` warns the owner once, in the hour before.

## Not there yet
- An answer is seen in Torch only. No email or WhatsApp tells the person.
- No pictures in a question.
- The "one hour to the first invoice" test needs a real new business owner. It has not been done.
