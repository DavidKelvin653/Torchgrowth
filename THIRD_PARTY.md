# Third-party components

Recorded 14 Dec 2026. Versions are pinned in `package.json` / `pnpm-lock.yaml`. `pnpm audit --prod`: no known vulnerabilities at time of recording.
SBOM: `pnpm sbom` writes `docs/sbom.cdx.json` (CycloneDX 1.5). Production dependency licences (`pnpm licenses list --prod`): MIT 86, Apache-2.0 11, ISC 9, LGPL-3.0-or-later 2, BSD-3-Clause 1, 0BSD 1, Python-2.0 1, CC-BY-4.0 1.

| Component | Version | Licence | Purpose | Integration | Notes / obligations |
|---|---|---|---|---|---|
| next (vercel/next.js) | 16.5.1 | MIT | Web UI + API routes | npm dependency | — |
| react / react-dom | 19.3.1 | MIT | UI | npm | — |
| graphile-worker | 0.18.1 | MIT | Durable Postgres job queue, cron, retries | npm; jobs enqueued via its SQL `add_job` inside our transactions | Chosen over BullMQ: no Redis needed |
| pg (node-postgres) | 8.23.1 | MIT | Database driver | npm | — |
| sharp | 0.35.6 | Apache-2.0 | Image decode/re-encode, graphic compositing | npm | Ships prebuilt **libvips** binaries (`@img/sharp-libvips-*` 1.3.5, **LGPL-3.0-or-later**), dynamically linked. Keep the libvips licence notice and allow relinking/replacement when distributing. |
| FFmpeg / ffprobe | system package (Debian bookworm in Docker) | LGPL-2.1+/GPL-2+ depending on build | Video probe, decode check, H.264/AAC normalization | Separate executable invoked with argument arrays | Debian's build includes libx264 (GPL). We run it as a separate program and do not link it; if you redistribute the Docker image, include FFmpeg/x264 source offer + licences. Get legal review before commercial redistribution. |
| pdfkit (foliojs/pdfkit) | 0.21.0 | MIT | Assembles LinkedIn PDF carousels from rendered slides | npm; externalized from the Next.js bundle and lazy-loaded | Chosen over pdf-lib (no release since 2022) |
| ai (vercel/ai, Vercel AI SDK) | 7.1.10 | Apache-2.0 | Shared AI engine: provider abstraction, tool calling, streaming, structured output | npm | Keep licence notice; mock models (`ai/test`) used in tests |
| @ai-sdk/openai, @ai-sdk/anthropic, @ai-sdk/google, @ai-sdk/openai-compatible | 4.0.138 / 4.0.123 / 4.0.143 / 3.0.107 | Apache-2.0 | Provider adapters (OpenAI, Claude, Gemini; DeepSeek, Qwen, Ollama via OpenAI-compatible) | npm | — |
| zod | 4.6.7 | MIT | Input + AI output validation | npm | — |
| luxon | 3.7.2 | MIT | IANA timezone / DST scheduling | npm | — |
| jose | 6.x | MIT | OIDC id_token verification (JWKS) | npm | — |
| @node-rs/argon2 | 2.2.2 | MIT | Owner password hashing (Argon2id) | npm | — |
| opentype.js | 2.0.2 | MIT | Text measurement + glyph paths for graphics | npm | — |
| Inter font (rsms/inter) | system fonts-inter (4.x) | OFL-1.1 | Graphic typography (bundled in `assets/fonts/`) | Files copied; licence at `assets/fonts/LICENSE-Inter.txt` | OFL: may not sell the font by itself; keep licence |
| tailwindcss / @tailwindcss/postcss | 4.3.5 | MIT | Styling | npm (dev/build) | — |
| class-variance-authority, clsx, tailwind-merge, @radix-ui/react-slot | 0.7.1 / 2.1.1 / 3.7.3 / 1.5.3 | Apache-2.0 / MIT / MIT / MIT | shadcn/ui-pattern primitives | npm | shadcn/ui (MIT) used as a **pattern** (cva + Slot); components hand-written, not copied, because the shadcn registry is not reachable from the build environment |
| lucide-react | 1.91.0 | ISC | Icons | npm | — |
| caniuse-lite | (transitive, via Next) | CC-BY-4.0 | Browser data for build tooling | transitive | attribution retained in package |
| vitest | 5.1.2 | MIT | Unit/integration tests | dev | — |
| @playwright/test | 1.66.0 | Apache-2.0 | E2E + responsive tests | dev | — |
| typescript, eslint, typescript-eslint, tsx | 5.9.3 / 10 / 8 / 4.23 | Apache-2.0 / MIT / MIT / MIT | Tooling | dev | TypeScript 7 (native) not adopted yet: Next.js compatibility unverified |

## Evaluated and not incorporated

| Upstream | Decision |
|---|---|
| gitroomhq/postiz-app (AGPL-3.0) | Not copied, linked or forked. Publishing/state design written clean-room from the spec and LinkedIn docs. |
| inovector/mixpost | Not used (PHP/Laravel; would need a second runtime). |
| Official platform SDKs (googleapis, google-ads-api, facebook-nodejs-business-sdk) | Not added for MVP 2: the YouTube, YouTube Analytics, Google Ads (read-only `searchStream`) and Instagram Graph calls are a handful of REST requests written directly against the official API references, which keeps the bundle small and avoids new dependencies. No new runtime dependencies were added in MVP 2. |
| taskforcesh/bullmq | Not needed: Graphile Worker avoids a Redis service. |
| nextauthjs/next-auth | Not adopted: single-owner credentials login is simpler as server sessions (hashed session IDs in Postgres, Argon2id, HttpOnly/SameSite cookies, CSRF tokens). |
| remotion-dev/remotion | Not used (conditional commercial licence). Template videos are rendered with Sharp scenes + FFmpeg `xfade` instead. |
| BerriAI/litellm | Not needed: the Vercel AI SDK covers every provider in-process. |
| langchain-ai/langgraphjs (MIT) | Evaluated for MVP 3; not added. Durable, resumable orchestration is already provided by Graphile Worker + PostgreSQL; a graph framework would duplicate state and add dependencies. Revisit if mission graphs become complex. |
| ollama/ollama (MIT) | Supported as a self-hosted model server through its OpenAI-compatible `/v1` API; no code copied or bundled. |
| pgvector/pgvector (PostgreSQL licence) | Optional for MVP 3 memory (Phase E) when the owner's database provides the extension; not required. |
| openai/whisper, hexgrad/kokoro, lottie-web, motion-canvas | Evaluated for MVP 4 Phase E (Commercial Studio); not added. The studio renders with the existing FFmpeg + Sharp + opentype.js stack; voiceovers are owner-uploaded audio with a consent confirmation; subtitles come from the owner's own scene text. |
