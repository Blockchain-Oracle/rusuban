<p align="center">
  <a href="https://rusuban.xyz">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset=".github/assets/banner-dark.png" />
      <source media="(prefers-color-scheme: light)" srcset=".github/assets/banner-light.png" />
      <img src=".github/assets/banner-light.png" width="960" alt="Rusuban 留守番. Everything that needs you, handled by your own agent. A personal agent on its own Fly.io Sprite, reaching your accounts only through Sprites connectors. Nothing leaves without your OK." />
    </picture>
  </a>
</p>

<h1 align="center">Rusuban · 留守番</h1>
<p align="center">Everything that needs you, handled by your own agent.<br/>It calls businesses from its own number, talks with you, sorts your mail, chases refunds, runs web errands, builds spreadsheets and mini apps, researches with quotes it checks and opens pull requests. Nothing leaves without your OK.</p>

<p align="center">
  <a href="https://rusuban.xyz/demo"><b>Demo</b></a>
  &nbsp;·&nbsp;
  <a href="https://app.rusuban.xyz/try"><b>Try it free</b></a>
  &nbsp;·&nbsp;
  <a href="https://app.rusuban.xyz"><b>Open the app</b></a>
  &nbsp;·&nbsp;
  <a href="https://rusuban.xyz/live"><b>Watch it live</b></a>
  &nbsp;·&nbsp;
  <a href="https://rusuban.xyz/docs"><b>Docs</b></a>
  &nbsp;·&nbsp;
  <a href="https://rusuban.xyz/setup"><b>Set up your own</b></a>
</p>

Rusuban is a personal agent that lives on its own **Fly.io Sprite** and reaches every account and service through **Sprites connectors**, so no provider API key sits on the machine it runs on. It reads Gmail, Calendar, Drive, Slack and Box, lets **TypeSafe Jev** decide what needs you, remembers by meaning in **Pinecone**, keeps evidence and its own ledger in **Box**, and can think with **Ollama Cloud**, OpenAI, Anthropic or Gemini. It phones businesses from its own number, talks with you out loud, runs web errands in a browser you can watch and keeps a picture of every step, builds spreadsheets and mini apps from your data, researches with quotes it checks word for word, and turns "fix this in my repo" into a pull request. You use it from the web, an iPhone, an Android phone or the Mac. To try it without setting anything up, **Rusuban Cloud** gives you your own agent for 24 hours, no sign-up.

Built for **Fly.io Hacksgiving 2026**. Jump to [how Rusuban meets the hackathon](#how-rusuban-meets-the-hackathon).

*Rusuban* (留守番) is Japanese for the one who minds the house while you're away.

## The problem

Every week, a few things need you, and they hide in five apps. A client wants to move Thursday. An airline still owes you a refund. A subscription quietly went up. A pharmacy needs a call. Nobody does these unless you do, so someone has to:

1. read the inbox, the calendar and Slack to spot what matters;
2. work out which of it needs you, and by when;
3. draft the reply, the refund claim, the call or the code change;
4. remember to chase it in three days.

Miss one and the refund window closes, or two meetings land on top of each other.

Today's helpers stop short. **Filters and reminders** sort your mail and ping you; they do none of the work. **Personal agents** can now read your accounts and act, but people report them deleting an inbox after being told to confirm first, or stopping to ask at every step. And **disconnecting** an app from some of them doesn't erase what they already read.

## The idea

Rusuban is your own agent on its own computer. It reads what you connect, sorts what needs you with Jev, and drafts the reply, the claim, the call or the pull request. The model can only **propose**: every outward action becomes an approval card showing exactly what will go out and to whom, checked again right before it is sent. You approve, edit or say no. Your job becomes saying yes.

**A real example.** On 25 November Rusuban read a Google Play email in the developer's Gmail and Jev judged it money owed. It opened a case, *Refund owed ₦253.33*, and saved the email to a case folder in Box. Google's email takes no replies, so instead of drafting a claim to nowhere, the case says so and offers **Call them**. A call is its own card: who it calls, the fixed opening line ("Hi, I'm an AI assistant calling for …"), the goal, and what it may agree to. Nothing rings until the owner approves.

<p align="center">
  <a href="https://rusuban.xyz/docs/money-back">
    <img src=".github/assets/captures/case-detail.png" width="960" alt="A money-back case for Google Play: Refund owed ₦253.33, Status Found, evidence in a Box folder, buttons Call them, Mark resolved and Not a case, and a timeline of what the agent did" />
  </a>
</p>

The same card shape guards everything outward: an email reply, a calendar change, a phone call, a web errand's checkout, a pull request, a published live page.

| Who decides | What happens |
| --- | --- |
| **The model** | Proposes. A propose tool never causes an effect; it writes a card and the run ends. |
| **Code** | Checks the safety floor and your rules, compares hard terms (recipient, amount, date) with your own words, re-checks the target right before sending, and runs the stored action exactly once. |
| **Jev** | Judges whether your own words asked for this action. Not sure means the card asks. |
| **You** | Approve, edit, deny or undo. Emails wait 20 seconds so Undo still cancels them. |

Money, calls, deletes, new recipients, errands, pull requests and publishing **always ask**, whatever rules you add. Anything else skips its card only under an *allow* rule you confirmed on a second paired device, and only when your own latest message asked for it. [How approvals, rules and undo work](https://rusuban.xyz/docs/approvals).

## Demo video

<p align="center">
  <a href="https://rusuban.xyz/demo">
    <img src=".github/assets/demo-cover.png" width="960" alt="Watch Rusuban work: the live view of the developer's agent, blurred, with a play button" />
  </a>
</p>

The cover opens **[the demo page](https://rusuban.xyz/demo)**: a tour of the real app, and the recorded walkthrough when it is up. Then follow the proof on the developer's own agent, working right now:

1. Open **[Watch it live](https://rusuban.xyz/live)**. It shows what the agent did today, what is waiting on its owner, the money it found and its jobs, redacted by the agent itself through an allowlist ([`redact.ts`](apps/agent/src/public/redact.ts)).
2. Email the agent at the address shown there. Jev sorts the message within minutes, the agent drafts a reply, and the reply waits for the owner's OK before it reaches you. You can watch it on the same page.
3. Open **[the app](https://app.rusuban.xyz)** and choose *Watch Abu's agent live*: the same feed inside the product, without pairing.
4. Read the cards it made, captured from the real app: the [pull request card](https://rusuban.xyz/docs/code-tasks), the [phone call card](https://rusuban.xyz/docs/calls) and the [money cases](https://rusuban.xyz/docs/money-back).
5. Run **[Set up your own](https://rusuban.xyz/setup)** in your own Fly.io account.

## How it works

<p align="center">
  <a href="https://rusuban.xyz/docs/architecture">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset=".github/assets/diagrams/system-dark.png" />
      <source media="(prefers-color-scheme: light)" srcset=".github/assets/diagrams/system-light.png" />
      <img src=".github/assets/diagrams/system-light.png" width="960" alt="Rusuban's system: web app, iPhone and Android talk to the rusuban-agent Sprite (HTTP API, worker, SQLite); Upstash QStash wakes it every 5 minutes; the site reads a redacted feed; the worker sends signed jobs to the rusuban-workshop Sprite; both reach your accounts only through Sprites connectors" />
    </picture>
  </a>
</p>

[Open the detailed map](https://rusuban.xyz/docs/architecture) · [Edit the Mermaid source](.github/diagrams/system.mmd)

- **Two Sprites.** `rusuban-agent` runs one Hono service: the HTTP API, a worker and SQLite on the Sprite's own disk. `rusuban-workshop` runs code tasks and live-page builds with Codex or Claude Code, behind an outbound allowlist, with no GitHub, mail or anything that can send. The agent fetches the repo, sends it over a signed request, and opens the pull request itself after your OK.
- **Asleep until it's needed.** One Upstash QStash schedule posts a signed tick every 5 minutes. The agent answers at once, then runs whatever is due: checks, routines, chases, reminders, the morning brief. Any app request wakes it too.
- **Awake while it works.** Every unit of work holds a Tasks API lease through the Sprite's local socket ([`lease.ts`](packages/sprites/src/lease.ts)), so the Sprite doesn't sleep in the middle of it. If a send is cut short anyway, it becomes **May have run**, never a silent retry.
- **Rewind without re-sending.** Every deploy saves a Sprite checkpoint. Before a restore, the agent writes a manifest to Box (revoked devices, rule changes, every effect already sent), so nothing goes out twice, and every card still waiting expires instead of running.

**One approval, start to finish:**

<p align="center">
  <a href="https://rusuban.xyz/docs/approvals">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset=".github/assets/diagrams/approval-dark.png" />
      <source media="(prefers-color-scheme: light)" srcset=".github/assets/diagrams/approval-light.png" />
      <img src=".github/assets/diagrams/approval-light.png" width="960" alt="One approval: you ask for an email, the model proposes it, the gate checks the floor, rules and your own words and decides to ask, the card shows To, Subject and Message, you approve, the outbox holds it for a 20-second undo window, re-hashes the exact payload, and Gmail sends it once" />
    </picture>
  </a>
</p>

[Open the approval flow](https://rusuban.xyz/docs/approvals) · [Edit the Mermaid source](.github/diagrams/approval.mmd)

## Built on

| Piece | What it does in Rusuban | Where |
| --- | --- | --- |
| **Fly.io Sprites** | The agent and the workshop each live on a Sprite: sleep and wake, a public URL, services, Tasks API leases, checkpoints for Rewind, labels, and a network policy on the workshop. The installer is built on the `sprite` CLI. | [`packages/sprites`](packages/sprites/src) · [`installer`](apps/installer/src/main.ts) · [docs](https://rusuban.xyz/docs/sprites) |
| **Sprites connectors** | Every outside service, called with a placeholder key; the gateway adds the real one. The agent reads its connector list from the gateway at boot and every hour. | [`gateway.ts`](packages/sprites/src/gateway.ts) · [docs](https://rusuban.xyz/docs/connectors) |
| **TypeSafe Jev** | Every judgement call: does a new email, event or message need you, can it wait, how urgent is it; is this money owed; does a watched page match; did your own words ask for this action. | [`jev.ts`](apps/agent/src/integrations/jev.ts) · [`triage.ts`](apps/agent/src/modules/items/triage.ts) · [docs](https://rusuban.xyz/docs/jev) |
| **Pinecone** | Memory by meaning, one namespace per source. Disconnecting a source deletes its namespace and the items it kept. | [`memory.ts`](apps/agent/src/modules/memory/memory.ts) · [docs](https://rusuban.xyz/docs/pinecone) |
| **Box** | A folder per money case with the evidence, the append-only ledger of everything sent, Rewind manifests, and Box items in the brief. | [`box.ts`](apps/agent/src/integrations/box.ts) · [`ledger.ts`](apps/agent/src/core/ledger.ts) · [docs](https://rusuban.xyz/docs/box) |
| **Ollama Cloud** | On the live install it writes the drafts you review, and takes over the whole brain when the main provider is out of credit; it can be the only brain too (`glm-5.3`), through the same AI SDK loop and stall timers. | [`models.ts`](apps/agent/src/brain/models.ts) · [docs](https://rusuban.xyz/docs/models) |
| **OpenAI · Anthropic · Gemini** | The brain and a fast model from whichever one key you bring; Codex or Claude Code in the workshop. | [`models.ts`](apps/agent/src/brain/models.ts) |
| **Composio** | Gmail, Calendar and Drive, through a Custom API connector. | [`composio.ts`](apps/agent/src/integrations/composio.ts) |
| **GitHub · Slack · AgentMail** | Pull requests; mentions and messages in the brief; the agent's own address and the visitor lane. | [`github.ts`](apps/agent/src/integrations/github.ts) · [`slack.ts`](apps/agent/src/modules/items/slack.ts) · [`sources.ts`](apps/agent/src/modules/items/sources.ts) |
| **ElevenLabs + Twilio** | Phone calls on your own number, with a fixed AI disclosure no brief can change, and the transcript back. | [`elevenlabs.ts`](apps/agent/src/integrations/elevenlabs.ts) · [docs](https://rusuban.xyz/docs/calls) |
| **Browserbase · Firecrawl · Exa** | A real browser you can watch and take over (or one that only looks); page reads for watchers; web search for research. | [`browserbase.ts`](apps/agent/src/integrations/browserbase.ts) · [`web.ts`](apps/agent/src/integrations/web.ts) |
| **OpenAlex · arXiv** | Open paper indexes for research briefs; public APIs, no key. PDFs are read page by page and every quote is checked against them in code. | [`scholar.ts`](apps/agent/src/integrations/scholar.ts) · [`verify.ts`](apps/agent/src/modules/research/verify.ts) · [docs](https://rusuban.xyz/docs/research) |
| **Upstash QStash** | The signed 5-minute tick that wakes the agent. Not a connector: it calls the agent. | [`hooks.ts`](apps/agent/src/http/hooks.ts) |

## How Rusuban meets the hackathon

Fly.io asked for "a personal agent that lives on a Sprite" that uses "at least one Sprites connector", with a link to the code, a demo and "a sentence or two about what your agent does". There is no published scoring rubric, so the table below maps the two requirements, the deliverables, and the products of the judging partners.

| Requirement or partner | How Rusuban meets it | Check it here |
| --- | --- | --- |
| **"A personal agent that lives on a Sprite"** | The agent runs as a Sprite service on `rusuban-agent`, sleeps when idle and wakes on a signed tick or any request. A second Sprite, the workshop, runs untrusted code away from your accounts. | [`/health`](https://rusuban-agent-b6w3x.sprites.app/health) · [Watch it live](https://rusuban.xyz/live) · [Sprites docs](https://rusuban.xyz/docs/sprites) |
| **"At least one Sprites connector"** | Thirteen on the live install: OpenAI, Ollama, TypeSafe, Pinecone, Box, GitHub, Slack, AgentMail, ElevenLabs, Browserbase, Firecrawl, Exa, and a Custom API connector for Composio. Anthropic and Gemini are supported too. No provider API key is on either Sprite. | [`gateway.ts`](packages/sprites/src/gateway.ts) · [Connectors](https://rusuban.xyz/docs/connectors) |
| **Code, demo, a sentence or two** | This repository, the live agent and its demo, and the submission text. | [Demo](#demo-video) · [`.github/submission`](.github/submission/fields.md) |
| **TypeSafe Jev** | Jev makes every judgement call, including the trust check that decides whether one of your rules may skip a card. | [Jev docs](https://rusuban.xyz/docs/jev) |
| **Pinecone** | Memory per source namespace; disconnect deletes the namespace. | [Pinecone docs](https://rusuban.xyz/docs/pinecone) · [Memory](https://rusuban.xyz/docs/memory) |
| **Box** | Case evidence, the send ledger and Rewind manifests. | [Box docs](https://rusuban.xyz/docs/box) · [Rewind](https://rusuban.xyz/docs/rewind) |
| **Ollama** | Drafts on the live install, the automatic fallback when another provider is out of credit, and a full brain option. | [Models](https://rusuban.xyz/docs/models) |

## Proof

The developer's own agent has been running since 25 November 2026. On 27 November its public feed showed 97 things done that day, 5 cards waiting on the owner (two email replies, a call, a pull request and a live page), open money cases, a watcher, a web errand, two code tasks and a research brief.

| What | Where to see it |
| --- | --- |
| A research brief: how Fly.io bills a Sprite, running and asleep, with 8 quotes each found word for word in its source by code, saved to the owner's Box | [Research](https://rusuban.xyz/docs/research) |
| A pull request card: `Blockchain-Oracle/rusuban-playground`, a `/health` route, 2 files +13 −0, `npm test` passed | [Code tasks](https://rusuban.xyz/docs/code-tasks) |
| A phone call card with the fixed disclosure line | [Phone calls](https://rusuban.xyz/docs/calls) |
| A watcher that found *A Light in the Attic* at £51.77, under a £60 target | [Errands and watchers](https://rusuban.xyz/docs/errands) |
| A shopping errand that built a ₹500 cart under a ₹600 budget and stopped before paying | [Errands and watchers](https://rusuban.xyz/docs/errands) |
| *Disconnect and forget* on Slack: the activity reads "Disconnected Slack", then "Forgot everything from Slack" | [Live view](https://rusuban.xyz/docs/live-view) · [Memory](https://rusuban.xyz/docs/memory) |
| A Rewind to checkpoint v6: the email inside its undo window went out once, a removed device stayed removed, the waiting card expired instead of running | [Rewind](https://rusuban.xyz/docs/rewind) |

## The rest of the product

| Surface | What you do there |
| --- | --- |
| **Talk and threads** | A voice button beside the ask box: say several jobs at once and it answers out loud, opens a thread for each (they pop up as they start), and asks back only what it must. ElevenLabs listens and speaks; your own agent is the brain. [Talk and threads](https://rusuban.xyz/docs/voice) |
| **Home** | Your agent's own thread: its notes as things come in, cards waiting for you, the ask box (attach a PDF or text file there); on a wide screen, what waits for you and today's tasks on the right. [The app](https://rusuban.xyz/docs/the-app) |
| **Inbox and the brief** | What needs you, from Gmail, Calendar, Drive, Slack, Box and the agent's inbox, sorted by Jev; each item in one sentence with one next step (Write a reply, Add it to my calendar…) that starts the chat for you; a morning brief. [Brief](https://rusuban.xyz/docs/brief) |
| **Approvals** | Every card, with Approve, Edit, Deny, allow this once, in this conversation or always. [Approvals](https://rusuban.xyz/docs/approvals) |
| **Work** | Money back, research, calls, web errands, watchers, code tasks, live pages, papers and tables, with live steps. |
| **Calls** | It phones a business from its own number with a fixed AI disclosure, then gives you the recording, a transcript you can seek, and a calendar card if a time was agreed. [Calls](https://rusuban.xyz/docs/calls) |
| **Web errands and watchers** | A real browser you can watch and take over; any button that commits becomes a card, and the errand keeps a picture of every step as its receipt. Watchers tell you when a page drops in price, comes back in stock or changes. [Errands and watchers](https://rusuban.xyz/docs/errands) |
| **Tables** | Ask to see, compare or total something and get a table with a chart you can sort and search, saved as a Google Sheet or to Box (CSV and XLSX) and read back later. Numbers from your own records are read by code, never typed by the model. [Tables](https://rusuban.xyz/docs/tables) |
| **Papers** | Folders of papers by arXiv id, DOI, title or PDF; a reader that opens the PDF at the cited page; ask about a folder in a thread. [Papers](https://rusuban.xyz/docs/papers) |
| **Research** | A short answer from the web and open papers in which every quote was checked word for word, with its PDF page; saved to Box. [Research](https://rusuban.xyz/docs/research) |
| **Money back** | Refunds owed, price rises, trials about to bill and double charges, found in 90 days of mail. [Money back](https://rusuban.xyz/docs/money-back) |
| **Live pages** | Small dashboards built from your data, shown right in the thread, run in a sandbox with no network. [Live pages](https://rusuban.xyz/docs/mini-apps) |
| **You** | Activity, usage and a monthly limit, routines, memory, connections, rules, devices, the agent and Rewind, settings. [Rules](https://rusuban.xyz/docs/rules) · [Rewind](https://rusuban.xyz/docs/rewind) |

**Get it:** [web app](https://app.rusuban.xyz) · [Android APK](https://expo.dev/artifacts/eas/ribk9mlC-qemnI84kV4k8axrOL3wqwTlkNbFtwUsU9A.apk) · [Mac (Apple silicon)](https://rusuban.xyz/download) · iPhone through TestFlight. [Mobile apps](https://rusuban.xyz/docs/mobile-apps).

**Try it free.** [Rusuban Cloud](https://app.rusuban.xyz/try) starts an agent of your own in a few seconds, with no sign-up, for 24 hours: connect Gmail and the rest, and keep it with your email if you like it. Each trial is its own agent process with its own folder on the Cloud Sprite; the hub only starts it and passes it its requests, mail and ticks. Calls, code tasks and live pages need your own agent.

## Set up your own

On a Mac with the [`sprite` CLI](https://docs.sprites.dev):

```bash
curl -fsSL https://rusuban.xyz/install.sh | sh
```

It signs in to Fly.io, creates both Sprites in your account, sets up each connector from hidden prompts (keys are typed only there and kept by Fly.io), opens the Google sign-ins, creates the QStash tick, and prints a pairing code for the app. [Self-hosting](https://rusuban.xyz/docs/self-hosting).

## Run it locally

Node 24 and pnpm 11.

```bash
pnpm install
pnpm test          # approval engine, signatures, pairing, redaction, replay
pnpm check         # Biome
pnpm typecheck
pnpm --filter @rusuban/app web      # the app in a browser
pnpm --filter @rusuban/site dev     # the site and docs on :3100
```

| Folder | What it is |
| --- | --- |
| [`apps/agent`](apps/agent) | The agent service on the Sprite: Hono, SQLite, the worker, the brain, the approval engine, every module |
| [`apps/workshop`](apps/workshop) | The code-task and live-page runner on the second Sprite |
| [`apps/app`](apps/app) | The Expo app for web, iPhone and Android |
| [`apps/site`](apps/site) | The landing page and docs (Next.js + Fumadocs, static) |
| [`apps/cloud`](apps/cloud) | Rusuban Cloud: the hub on its own Sprite that starts a 24-hour agent per visitor and signs owners in by email |
| [`apps/desktop`](apps/desktop) | The Mac app (Tauri), with native notifications |
| [`apps/installer`](apps/installer) | The one-command installer and the release builder |
| [`packages/sprites`](packages/sprites) | Gateway discovery, Tasks API leases, checkpoints, signed requests |
| [`packages/shared`](packages/shared) · [`packages/brand`](packages/brand) | Shared constants; logos and design tokens |

## Honest limits

- The developer's live agent thinks with OpenAI, with Ollama Cloud writing drafts; if OpenAI runs out of credit, the agent switches to Ollama by itself. Anthropic and Gemini work through the same code but are not connected on that install.
- Talking and attaching files work on the web and the Mac; on phones they come with the newest app build (iOS build 10 in TestFlight, the APK on the site).
- The iPhone app waits on Apple's beta review for its public TestFlight link; the web app and the Android APK work today.
- Shopping stops at checkout. You pay in the live browser yourself.
- If you sign Codex in with a ChatGPT plan, that sign-in is kept on the workshop Sprite; API keys always stay in connectors.
- Disconnect and forget deletes a source's items and memories; money cases, Box evidence and the send ledger keep their record.
- The Usage screen prices OpenAI's models; other services are counted in tokens or requests.

## Licence

[MIT](LICENSE).
