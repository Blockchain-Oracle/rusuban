# Fly.io Hacksgiving 2026: submission fields

Ready to paste into the Hacksgiving form, in the form's order. The form publishes no character limits; the counts are given so the long fields stay short.

## 1. Your name

Abubakr Jimoh

## 2. Email address

(the address you want Fly.io to reach you at)

## 3. The email on your Fly.io account, if it's different from the one above

(only if your Fly.io account uses another address)

## 4. What is your agent called?

Rusuban

## 5. What does your agent do? A sentence or two is perfect.

Rusuban is a personal agent that lives on its own Fly.io Sprite and handles what needs you: it sorts your mail, calendar and Slack with Jev, finds refunds you're owed, calls businesses, runs web errands and watchers, and turns "fix this in my repo" into a pull request. Nothing leaves without your OK: each email, call, checkout or pull request waits on a card you can edit, approve or undo (calls, money and deletes always do), and every API key stays in a Sprites connector, never on the Sprite.

## 6. Which Sprites connector (or connectors) did you use?

TypeSafe (Jev), Pinecone, Box, OpenAI, GitHub, Slack, AgentMail, ElevenLabs, Browserbase, Firecrawl, Exa, and a Custom API connector for Composio (Gmail, Calendar, Drive). Ollama, Anthropic and Gemini are supported as the brain too.

## 7. Link to your code

https://github.com/Blockchain-Oracle/rusuban

(not live yet: the repository is pushed and made public only with your OK)

## 8. Link to your demo

https://rusuban.84.46.247.92.sslip.io/live

(replace with the video link once it is recorded; the live page stays as the second link in field 10)

## 9. Link to your post on X, Bluesky, LinkedIn, or Reddit (the one where you tagged @flydotio)

(the link to your post, once it is up; draft in [post.md](post.md))

## 10. Is there anything else you'd like the judges to know?

You can try it without an account. Open https://rusuban.84.46.247.92.sslip.io/live (or the app at https://app.rusuban.84.46.247.92.sslip.io and choose "Watch Abu's agent live") to see my own agent working right now, redacted by the agent itself. Email the address on that page: Jev sorts your message, the agent drafts a reply, and the reply waits for my OK before it reaches you.

How it uses the partners: Jev makes every judgement call (does this need you, is this money owed, does a watched page match, did your own words ask for this action). Pinecone holds memory, one namespace per source, so "disconnect and forget" deletes a whole namespace. Box keeps each refund case's evidence, the ledger of everything sent, and the manifest that lets Rewind restore a Sprite checkpoint without sending anything twice. Ollama is a full brain option through its connector.

How it uses Sprites: two Sprites per install. The agent sleeps between requests and wakes on a signed QStash tick every 5 minutes; each unit of work holds a Tasks API lease so the Sprite stays awake while it works; every deploy saves a checkpoint. Code from your repos runs on a second, locked-down Sprite with no GitHub or mail access, and the agent opens the pull request only after you approve the diff.

Anyone can run their own with one command on a Mac: curl -fsSL https://rusuban.84.46.247.92.sslip.io/install.sh | sh. Docs: https://rusuban.84.46.247.92.sslip.io/docs

---

## Deliverables

| Item | Status |
| --- | --- |
| Agent on a Sprite with at least one Sprites connector | Live: rusuban-agent and rusuban-workshop, 12 connectors |
| Link to the code | Waiting on your OK to push the repository to GitHub and make it public |
| Link to the demo | Live page ready now; the video still to be recorded ([script](demo-script.md)) |
| Public post tagging @flydotio, with a short demo | Draft in [post.md](post.md); you post it |
| The form | Text above; you submit it |
| Web app, Android APK, docs | Live |
| iPhone TestFlight public link | Waiting on Apple's beta review |
