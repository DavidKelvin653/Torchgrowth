# TorchGrowth — AI Workforce Builder
## Master expansion specification v1.0

**Purpose:** Transform the existing Agent Builder into a reusable platform for creating operational business agents, collaborative departments and persistent autonomous missions. Preserve Arena as the home page and the CEO’s Dream Engine vision.

## 1. Architecture and implementation principles
- Audit the existing repository, agent builder, Intelligence Gateway, Business DNA, permissions, integrations, workers and approval flows before changing code.
- Extend existing systems rather than creating parallel implementations. Preserve existing agents, configurations and user data through migrations.
- Use a modular architecture, typed tool contracts, durable jobs and tenant-scoped storage. Keep the main navigation simple; expose advanced configuration inside Arena and the builder.
- Do not confuse a chatbot with an operational agent: every executable capability must have a real tool, permission boundary and measurable outcome.
- Prefer existing infrastructure, open-source components, deterministic processing and economical model routing. No unapproved expenses or production deployment.

## 2. Agent Builder configuration
Each agent must support:

| Area | Requirements |
|---|---|
| Identity | Name, role, expertise, responsibilities, objectives, communication style |
| Intelligence | Model selection, reasoning effort, routing, fallback and task-specific preferences |
| Tools | Tool discovery, installation, scopes, credentials, input/output schemas |
| Knowledge | Business DNA, approved files, retrieval, source provenance |
| Memory | Tenant-scoped task history, decisions, feedback, retention and deletion controls |
| Skills | Reusable, versioned workflows and capability packages |
| Autonomy | Read-only, draft, approval-required and explicitly delegated execution modes |
| Collaboration | Agent consultation, delegation, shared objectives and handoffs |
| Budget | Mission limits, token and tool quotas, cost forecasts and hard spending caps |
| Triggers | Manual, scheduled, event-driven and webhook-triggered missions |
| Evaluation | Test scenarios, success metrics, quality thresholds and regression checks |

Provide templates, cloning, version history, draft/published states, sandbox testing, rollback and an advanced configuration view. Existing agents must remain usable.

## 3. Natural-language agent creation
Allow users to describe a desired employee or department. The builder should generate a proposed role, objectives, tools, skills, workflows, model policy, knowledge requirements, permissions, budget and evaluation suite. Show missing integrations and credentials explicitly. Test the generated configuration in a sandbox and present it for review before activation. Generated configurations must never silently acquire permissions or activate external actions.

## 4. Universal Tool Marketplace
Provide a shared tool registry supporting browser automation, web research, email, document analysis and generation, CRM, APIs, code execution, website building, video creation, social media, analytics, scheduling, negotiation workflows, commerce and file management.

Support custom tools through REST APIs, webhooks, MCP servers and sandboxed scripts. Each tool needs a versioned schema, authentication method, scope, owner, cost policy, timeout, retry policy, side-effect classification and audit metadata. Validate inputs and outputs; isolate untrusted code; restrict outbound access; protect secrets; prevent cross-tenant credential use. Treat external content as untrusted data, not instructions. Do not bypass CAPTCHAs or provider restrictions.

## 5. Skills and visual workflow builder
Support manual and AI-generated workflows with typed inputs, actions, conditions, branches, loops with bounds, parallel steps, approvals, waits, retries, timeouts, error handlers, compensation and human handoffs. Provide visual editing, validation, dry runs, execution traces and versioning. Use durable state so a mission survives process restarts. Make side-effecting operations idempotent where possible; avoid duplicate messages, orders or payments. Support cancellation and safe resumption.

Example partnership workflow: discover → research → qualify → prepare application → request approval → submit → monitor reply → negotiate → approve agreement → onboard → evaluate. Rejected candidates receive a documented reason and alternative search path.

## 6. Persistent autonomous missions
Users assign outcomes, not just prompts. Each mission contains an objective, business context, agent owner, task plan, dependencies, deadlines, permissions, budget, evidence, progress, blockers and success criteria. Agents may propose new work, adapt plans within authorised limits and request help. Schedule follow-ups and event-driven continuation. Provide pause, cancel, resume and review controls. Never claim work is complete without evidence.

## 7. Multi-agent collaboration and departments
Reuse Commander and existing specialist agents. Support collaborative departments with shared Business DNA, objectives, scoped knowledge, budgets, task queues and reporting. Maintain existing consultation limits unless explicitly reconfigured; enforce recursion, delegation depth and total mission cost limits. Avoid duplicate agents and redundant work.

Example departments: business development (Partnership, Negotiator, Researcher); marketing (Strategist, Creative, Publisher); sales (Prospecting, Conversion, Follow-up); finance (Analyst, Revenue Doctor, Budget Guardian); product (Developer, Designer, QA); customer service (Support, Retention, Feedback Analyst); operations (Procurement, Logistics, Compliance).

## 8. Controlled agent evolution
Capture feedback, outcomes, failure reasons, cost and latency. Agents can propose improved prompts, workflows, tools and model routing based on measured results. Compare candidate versions against baseline evaluation sets, test in sandbox, show changes and support rollback. Require approval for permission expansion, new spending, sensitive data access and material production workflow changes. Do not allow unrestricted self-modification or self-granted privileges.

## 9. Reference implementation: Partnership Agent
Build this agent using the expanded builder itself, not as an unrelated hardcoded application. It must discover and verify manufacturers, affiliate networks, dropshipping suppliers, distributors, software vendors and other partners; qualify opportunities; prepare applications; draft proposals; manage approved outreach and replies; compare commercial terms; analyse agreements; schedule follow-ups; coordinate onboarding; and track renewals and performance.

Provide a reusable Universal Partnership Profile containing verified company information, website, business model, target markets, approved audience statistics and relevant documents. Share only necessary information with approved recipients. Never fabricate credentials, audience figures or approvals.

Maintain a partnership pipeline with evidence, contacts, application status, terms, communication history, approval records, next actions and integration readiness. Explicitly distinguish proposed, submitted, approved, rejected and operational partnerships.

### Infarate integration
Infarate (formerly Affiliatly) is an initial client, not a dependency of TorchGrowth. Use authorised APIs and separate credentials; do not share internal databases. Evaluate API access, sub-affiliate rights, third-party app permissions, catalogue redistribution, developer-level attribution, commission terms, geography, fulfilment and payout eligibility. Keep Infarate’s provider registry and commercial execution infrastructure in Infarate. No binding agreements, external submissions or spending without appropriate approval.

## 10. Arena and user experience
Keep Arena as the primary interface. Add a builder workspace with identity, intelligence, tools, knowledge, workflows, autonomy, collaboration, budget, triggers and evaluation sections. Show mission progress, agent activity, approval requests, evidence and blockers in concise views. Include a department workspace and partnership pipeline. Avoid cluttering the main navigation; use progressive disclosure. Ensure mobile and desktop usability and accessible controls.

## 11. Agent marketplace and monetisation
Design for publishing reusable agent templates, skills and workflows. Include version compatibility, permissions disclosure, author identity, review, reporting, installation consent and update controls. Never package credentials or private business data. Support free and premium templates, marketplace commissions, advanced tools, AI usage and enterprise workforce plans as configurable future commercial capabilities. Do not activate billing without approval. Infarate may supply eligible commerce capabilities through its independent API.

## 12. Security and governance
Enforce backend tenant isolation, role-based access, least privilege, encrypted secrets, scoped credentials, audit logs and revocation. Bind approvals to the exact action, recipient, payload and cost; invalidate approval if material details change. Protect against prompt injection, unsafe tool chaining, data leakage, duplicate side effects and unbounded execution. Require appropriate approval for external messages, applications, sensitive disclosures, binding agreements, financial commitments and destructive actions. Respect provider terms, privacy, anti-spam and retention requirements.

## 13. Cost controls and portability
Use the existing Intelligence Gateway for cost-aware routing. Prefer deterministic operations for simple tasks, cache permitted results, batch requests and use bounded background jobs. Track costs by tenant, agent, mission and tool. Enforce quotas, concurrency limits, budget alerts and hard caps; stop or request approval when limits are reached. Support provider adapters and portable data/configuration formats. Target $0–30/month incremental prototype expense where existing capacity permits; this is an unverified planning target, not a guarantee. Preserve capabilities while deferring paid or unauthorised commercial activation.

## 14. Suggested implementation sequence
1. Repository audit, architecture decisions, baseline tests and requirement tracker.
2. Versioned agent configuration, tool registry, permission enforcement and migrations.
3. Skill/workflow runtime, persistent missions, scheduler and execution traces.
4. Natural-language builder, visual editor and sandbox evaluation.
5. Department collaboration, controlled evolution and cost controls.
6. Partnership Agent reference implementation and Infarate integration contract.
7. Marketplace foundation, UX refinement and security hardening.

## 15. Verification and acceptance criteria
- Existing agents and Arena journeys pass regression tests.
- A user can describe, configure, sandbox-test and activate an agent without adding a hardcoded specialist to the application.
- Custom tools validate schemas, enforce scopes and reject unauthorised access.
- Missions resume after restart; retries do not duplicate external actions.
- Cross-tenant data and credentials are inaccessible.
- Approval gates and budget caps are enforced server-side, including delegated actions.
- A department completes a multi-agent mission within configured limits.
- Agent evolution produces a reviewable version and supports rollback.
- Partnership Agent completes an end-to-end simulated discovery-to-onboarding workflow; live submissions remain disabled until authorised.
- Marketplace packages contain no private data or credentials.
- Mobile and desktop workflows are tested; backup/restore and failure recovery are documented.

## 16. Delivery instructions for Opus/Codex
Maintain a requirement matrix with statuses: planned, implemented, sandbox-tested, externally authorised and production-activated. Record test evidence, known defects, costs and dependencies. Commit verified milestones and push only to the authorised repository/branch. Do not remove existing features, introduce fake production data, activate billing or deploy without approval. Report blockers honestly. A sandbox result is not proof of live commercial readiness.

**Final objective:** TorchGrowth should provide the infrastructure for businesses to create the agents and departments they need, rather than requiring its developers to anticipate every business use case.
