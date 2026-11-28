# BACK-184 desk: interview guide and screener (DRAFT)

> **Draft, not ratified: no outreach until the owner ratifies segment, contacts and criteria.**
> This file authorises no contact with any person or company. It names no one. Contact lists, channels, the incentive (if any) and the recording choice are owner decisions (brief section 10, items 1 and 2; Jira BACK-3, BACK-175 Q1). Date: 2026-11-28.

Hypothesis tested: **M1**, there is external demand for some segment (`decision-brief.md` section 5): 12 interviews (6 solo developers, 3 nontechnical builders, 3 small teams of 2 to 10); record workaround, frequency, budget and willingness to try a paid pilot; **at least 3 credible paid-pilot commitments** or equivalent budget-backed evidence; founder utility logged separately. Everything below is a proposal.

## 1. Rules of the interview

1. **Discovery, not a pitch.** Ask about the person's current work and spending first; show nothing until the end, and then only a description, never the live prototype, never real data. Kawalys is an owner-only prototype (owner-only Personal Alpha, no customers): say so if asked.
2. **No price is offered or suggested.** Elicit the respondent's own budget and current spend. No payment is collected, no account is created for them, no customer is onboarded (brief section 2).
3. **No claim that Kawalys works for them.** No promise of dates, features or availability. Never describe demo data as live telemetry.
4. **No customer or private data of theirs is requested.** Ask what they use, not for screenshots, repositories or credentials. Stop them if they start sharing secrets.
5. **Competitors are discussed neutrally.** Use the dated list in [competitor-terms-matrix.md](competitor-terms-matrix.md) for facts; do not disparage.
6. **Arabic.** Offer the interview in English or Arabic (native speaker or reviewed script); the BACK-3 hypothesis about Arabic-first needs Arabic-speaking respondents in segment B. Arabic wording of consent needs owner or qualified review before use.

## 2. Segments (proposed in comment 19203, not ratified)

| Seg. | n | Who | Why in the sample |
|---|---|---|---|
| A | 6 | Solo developers or founders running AI coding agents across repos | v1's "not a buyer" withdrawn as a conclusion; tested here |
| B | 3 | Nontechnical builders or buyers commissioning software (BACK-3 segments 2 and 3), including Arabic-speaking | Role-adaptive explanation and Arabic-first hypotheses |
| C | 3 | Small teams of 2 to 10 | Scoped sharing, second principal, audit (X1) |

Do not mix segments when scoring. A result in one segment does not count toward another.

## 3. Screener (internal checklist; ask the owner-approved contact only after ratification)

Qualify only if **all** of the first four hold; the fifth sorts the segment:

1. They personally make or influence a decision about developer or AI tooling spend (or would pay out of their own pocket).
2. In the last 30 days they ran AI coding agents or commissioned AI-built software.
3. They work on at least two projects or repos, or one project with at least one other person (segment-specific).
4. They are **not** an employee, contractor, relative or business partner of the owner, and not a competitor's staff.
5. Segment: A solo, B nontechnical, C team of 2 to 10.

Disqualify, and log "screened out" without further questions, when they are not a decision maker and cannot name who is. Record the screener result and the source of the contact (owner-supplied list identifier only; no personal data in the repo).

## 4. Consent wording (draft for owner and qualified review)

Read before anything else; ask for a clear yes, in the language of the interview.

> "Thank you for your time. This is a short research conversation about how people keep track of software projects and AI coding tools. It is not a sales call, and there is nothing to buy today.
> - **Who we are and why.** [Owner-approved name of the organisation] is exploring whether a tool would be useful. We are not selling anything now and cannot promise that any product will exist.
> - **What we record.** With your permission only, we take notes [and/or an audio recording]. We note your role, tools and opinions, not your name in any report. You can say 'off the record' at any time.
> - **What we do not want.** Please do not share passwords, keys, customer data or private source code.
> - **How long we keep it.** [Owner to set retention, for example notes deleted after the analysis is finished.] You can ask us to delete your notes at any time at [owner-approved contact].
> - **Voluntary.** You can skip any question and stop whenever you like. [If an incentive is offered: owner-approved wording; none is assumed here.]
> - **Pilot interest.** At the end we may ask whether you would want to try a paid pilot in future. Saying yes now does not bind you or us; no payment is taken."
>
> "Do you agree to continue? Do you agree to notes? Do you agree to audio recording?" (three separate yeses; record each)

Open items for the owner: legal entity named in consent, retention period, whether audio is allowed, whether an incentive exists, data-protection review for the respondent's country. Until these are set, no interview is run.

## 5. Script (about 30 to 40 minutes)

### Part 1: context (all segments, 5 minutes)
1. What do you build or manage, and with what team size?
2. Which AI coding tools and which providers do you use today, and how often (daily, weekly)?
3. Walk me through the last time you needed to know "where is this project really at" or "did that deploy break something".

### Part 2: pillar probes (25 minutes). Ask about the past, not the future. Follow "what did you do about it?" and "what did it cost?"

**Cognitive Core (evidence and memory)**
- When did an AI agent or a teammate give you a status that turned out wrong or stale? What did you do to check it?
- Where do you keep decisions and the reasons for them? How often do you lose that context?
- How much time per week goes to reconstructing "what happened and why"? Which tools do you use for that today (include whether you use Claude with connectors or its artifacts, and what is missing)?
- *Probe the Claude alternative:* "If your assistant could show a dashboard with the source and freshness of each figure, what would still be missing?"

**Visual Intelligence**
- When you look at several projects or agents at once, what do you look at? A list, a board, a diagram, a map?
- Describe a time a picture of the project would have helped you decide faster, or a time a fancy view got in the way.
- Do you share views with someone who is not technical? What do they ask you afterwards?

**Software Factory (agent workflow)**
- How do you run more than one AI agent or provider on a task today? Who reviews the output and how?
- What goes wrong in that process (rework, lost context, cost, quota)? Last example.
- Have you tried a tool that runs agents in parallel or orchestrates them? Which, why did you stay or stop?

**Multi-provider agent integration**
- Which providers do you use, and do you switch among them? Why? Do you pay by subscription or by API key, and roughly how much per month today?
- Do you worry about terms or limits when connecting tools to your subscription? Have you hit them?

**Segment-specific**
- A: how much of the above is just "me and my terminal"? What would make you pay rather than build your own script or artifact?
- B: how do you know whether what you commissioned or generated actually works and is safe to release? Who explains it to you, in what language, and what do they get wrong?
- C: who can see what today? Have you ever needed to hide one project's information from someone? Who approves a risky agent action?

### Part 3: budget and commitment (5 minutes, the M1 evidence). Never name a price.
1. What do you spend each month today on tools in this area (project tracking, AI subscriptions, observability, portals)? Who approves that spend?
2. If a tool removed [the pain they named] reliably, what would that be worth to you each month? (Their number only.)
3. What would it have to do, or prove, before you would pay? What is your current alternative if you do not?
4. "Would you be willing to take part in a paid pilot later, on real terms you would see first? What would you need from us, who else must say yes, and when could you decide?"
5. Ask for the specific next step they would take, and let them name it (for example: put pilot budget in writing, introduce the budget holder, or offer to send a written statement of intent later). Do **not** ask them to pay, sign or send anything now; any commitment document is the owner's to draft after ratification.

### Close
Thank them, restate what is recorded, remind them how to withdraw. Offer to send the notes summary. No promise of follow-up beyond that.

## 6. Recording template (one row per interview; keep out of the repo if it identifies anyone)

`id | segment | date | screener pass | consent notes/audio | current workaround | frequency | monthly spend today | stated willingness-to-pay (their words) | pain intensity 1-5 | alternative named (Claude artifacts / portal / agents / none) | pillar signals (CC, VI, SF, MP: yes/no/unclear + quote) | commitment tier (below) | founder-utility note`

Keep **founder utility** (the interviewer's own interest) in a separate column and never count it as demand (brief section 2).

## 7. Mapping answers to the M1 threshold (proposal)

**Commitment tiers (assigned by the notes, not by the respondent's politeness):**

| Tier | Meaning | Counts toward M1? |
|---|---|---|
| T0 | Polite interest only, no pain or no spend | No |
| T1 | Real pain, current paid workaround, but no stated budget or decision path | No (kept as evidence of need) |
| T2 | Pain + current spend + names a budget holder and a decision date, would see terms before deciding | Counts as "equivalent budget-backed evidence" only if the owner ratifies this reading |
| **T3 (credible paid-pilot commitment)** | **All of:** (a) specific pain tied to a pillar; (b) a current paid alternative or workaround with a stated monthly spend; (c) the decision maker is the respondent or is named and reachable; (d) the respondent states a budget range or a written intention to pay for a pilot, in their own numbers; (e) the respondent proposes a concrete next step with a date; (f) no incentive or relationship pressure | **Yes** |

Rules:
- **M1 passes** when at least **3 interviews** reach T3 (the brief's pass line), with the segment of each recorded. Whether the 3 must come from the same segment or may be mixed is an **owner decision**; the proposal is to report both ways and let the checkpoint judge (the brief says "for some segment").
- **M1 fails for a segment** when fewer than 3 T3 across the interviews run for it, or when T3 cases all name Claude artifacts or a portal as sufficient. Missing data is not proof of failure (brief section 5): record "not tested" for segments with fewer interviews than planned.
- Negative answers count: log "no budget", "would use Claude", "would build it myself" with the same care as positives.
- A T3 commitment is **not** revenue, a price, or a customer; it never triggers onboarding or billing (BACK-176/177 gates).
- The brief's v1 H3 (at least 3 of 6 to 8 interviewees with a workaround and budget) stays valid for the scoped-sharing small-team hypothesis (segment C only).

## 8. Pillar mapping (what each answer tells you)

| Pillar | Positive signal | Negative signal |
|---|---|---|
| CC | Recurring stale-status or lost-decision pain with measurable time cost; current Claude-based setup lacks per-source freshness, history or scoped sharing | Claude with connectors already solves it for them |
| VI | Named decisions made slower by lists; non-technical people ask for pictures | Lists are enough; views are "nice to have" |
| SF | Manual two-agent handoffs cause rework; they pay for orchestration today | Free tools or CLIs suffice |
| MP | They actually use more than one provider and pay for more than one | Single provider; terms or quota fears block integration |

## 9. Stop rules
Stop the interview if the respondent shares secrets or customer data, withdraws consent, or asks for a product or price commitment; do not respond with one. Stop the whole program if any step would need a paid tool, a recruitment service, an account, or contacting someone not on the owner-ratified list.
