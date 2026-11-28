# Rusuban · 留守番

**Everything that needs you, handled by your own agent.**
It sorts your mail, chases refunds, calls businesses, researches with quotes it checks, runs errands and writes code, and nothing leaves without your OK.

Built for Fly.io Hacksgiving 2026: a personal agent that lives on a Fly.io Sprite and reaches every account through Sprites connectors.

<p align="center"><img src="../assets/banner-light.png" width="960" alt="Rusuban: everything that needs you, handled by your own agent" /></p>

## The problem

Every week, a few things need you, and they hide in five apps. A client wants to move Thursday. An airline still owes you a refund. A subscription quietly went up. A pharmacy needs a call. Nobody does these unless you do, so someone has to:

1. read the inbox, the calendar and Slack to spot what matters;
2. work out which of it needs you, and by when;
3. draft the reply, the refund claim, the call or the code change;
4. remember to chase it in three days.

Miss one and the refund window closes, or two meetings land on top of each other.

Filters and reminders sort your mail and ping you, but do none of the work. Personal agents can now read your accounts and act, but people report them deleting an inbox after being told to confirm first, or stopping to ask at every step. And disconnecting an app from some of them doesn't erase what they already read.

## The idea

Rusuban is your own agent on its own computer, a Fly.io Sprite. It reads what you connect, sorts what needs you with Jev, and drafts the reply, the claim, the call or the pull request. The model can only propose: every outward action becomes a card showing exactly what will go out and to whom, checked again right before it is sent. You approve, edit or say no. Your job becomes saying yes.

**A real example.** On 25 November it read a Google Play email in my Gmail, and Jev judged it money owed. It opened a case, *Refund owed ₦253.33*, and saved the email to the case's folder in Box. Google's email takes no replies, so the case says so and offers **Call them**. A call is its own card: who it calls, the fixed opening line ("Hi, I'm an AI assistant calling for …"), the goal and what it may agree to. Nothing rings until I approve.

<p align="center"><img src="../assets/captures/case-detail.png" width="960" alt="A money-back case for Google Play: Refund owed ₦253.33, evidence in Box, Call them" /></p>

The same card guards an email reply, a calendar change, a phone call, a web errand's checkout, a pull request and a published live page. Money, calls, deletes, new recipients, errands, pull requests and publishing always ask; anything else skips its card only under a rule you confirmed on a second device. Emails wait 20 seconds after you approve, so Undo still cancels them.

## What it does

- **Home and Inbox:** Home is your agent's own thread, where its notes arrive. Gmail, Calendar, Drive, Slack, Box and its own inbox are sorted by Jev; each item that needs you comes as one sentence with one next step ("Write a reply") that starts the chat for you; a morning brief.
- **Money back:** refunds owed, price rises, trials about to bill and double charges, found in 90 days of mail, with evidence in Box.
- **Phone calls:** on your own Twilio number through ElevenLabs, with a fixed AI disclosure no brief can change, and the transcript back.
- **Errands and watchers:** a real browser you can watch and take over, stopping at checkout; page watchers for price drops and restocks.
- **Code tasks:** "add a /health route to my repo": a coding agent works on a second, locked-down Sprite; you read the diff and approve a draft pull request.
- **Talk and threads:** say several jobs at once and it answers out loud, opens a thread for each (they pop up as they start), and asks back only what it must. ElevenLabs is the ears and voice; your own agent is the brain, with every tool and card.
- **Research:** a short answer from the web and open papers (OpenAlex, arXiv) in which every quote was found word for word in its source by code, with its PDF page; saved to Box. Attach a PDF in any thread and ask about it.
- **Live pages:** small dashboards from your own data, shown right in the thread, run in a sandbox with no network.
- **Memory, rules, routines, activity, usage, devices and Rewind,** all on the You screen.

It runs on the web, an iPhone, an Android phone and the Mac.

## How it works

<p align="center"><img src="../assets/diagrams/system-light.png" width="960" alt="Rusuban's system: apps, the agent Sprite, the workshop Sprite, QStash, and Sprites connectors" /></p>

- **Two Sprites.** The agent Sprite runs the API, a worker and SQLite on its own disk. The workshop Sprite runs code from your repos behind an outbound allowlist, with no GitHub, mail or anything that can send.
- **No API keys on the Sprites.** Every service is reached through a Sprites connector with a placeholder key; the gateway adds the real one.
- **Asleep until needed.** A signed QStash tick every 5 minutes, or any app request, wakes it. Each unit of work holds a Tasks API lease, so the Sprite stays awake while it works; a send cut off by a restart is marked "May have run", never retried.
- **Rewind without re-sending.** Every deploy saves a checkpoint. Before a restore, the agent writes a manifest to Box, so nothing goes out twice, and every card still waiting expires instead of running.

## The partners

| Partner | What it does in Rusuban |
| --- | --- |
| **TypeSafe Jev** | Every judgement call: does this need you, how urgent, is this money owed, does a watched page match, did your own words ask for this action. |
| **Pinecone** | Memory by meaning, one namespace per source; disconnect and forget deletes the namespace. |
| **Box** | Case evidence, the ledger of everything sent, and Rewind manifests. |
| **Ollama** | Writes the drafts you review, takes over when the main model provider is out of credit, and can be the whole brain. |

## Try it

- **Try it free, no sign-up:** https://app.rusuban.xyz/try (your own agent on Rusuban Cloud for 24 hours)
- **Watch it live:** https://rusuban.xyz/live (email the address there and watch the reply wait for my OK)
- **The app:** https://app.rusuban.xyz
- **Docs:** https://rusuban.xyz/docs
- **Your own, in your Fly.io account:** `curl -fsSL https://rusuban.xyz/install.sh | sh`

## Limits

My live agent thinks with OpenAI, with Ollama writing drafts and taking over if OpenAI runs out of credit; Anthropic and Gemini work through the same code but aren't connected on that install. Attaching files on phones arrives with the next app build. The iPhone app waits on Apple's beta review for its public TestFlight link. Shopping stops at checkout: you pay in the live browser yourself.
