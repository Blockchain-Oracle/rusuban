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

Rusuban is a personal agent on its own Fly.io Sprite that does the jobs you keep putting off: it phones businesses from its own number, talks with you out loud, sorts your mail, calendar and Slack with Jev, chases refunds you're owed, runs web errands in a browser you can watch, keeps an eye on prices and pages, builds spreadsheets and mini apps from your data, researches with quotes it checks word for word, and turns "fix this in my repo" into a pull request. Nothing goes out without your OK, and no API key ever sits on the Sprite: they all stay in Sprites connectors.

## 6. Which Sprites connector (or connectors) did you use?

TypeSafe (Jev), Pinecone, Box, Ollama, OpenAI, GitHub, Slack, AgentMail, ElevenLabs, Browserbase, Firecrawl, Exa, and a Custom API connector for Composio (Gmail, Calendar, Drive). Anthropic and Gemini are supported as the brain too.

## 7. Link to your code

https://github.com/Blockchain-Oracle/rusuban

## 8. Link to your demo

https://rusuban.xyz/demo

(the demo page: the real app in 11 screens, the live feed of my own agent, and how to try it; the walkthrough film goes on the same page when it is recorded)

## 9. Link to your post on X, Bluesky, LinkedIn, or Reddit (the one where you tagged @flydotio)

(the link to your post, once it is up; draft in [post.md](post.md))

## 10. Is there anything else you'd like the judges to know?

You can try it without an account, two ways. "Try it free" at https://app.rusuban.xyz/try gives you an agent of your own on Rusuban Cloud in a few seconds, for 24 hours, with no sign-up: connect Gmail, ask it to research something, attach a PDF. Or open https://rusuban.xyz/live to see my own agent working right now, redacted by the agent itself; email the address on that page, and the reply it drafts waits for my OK before it reaches you.

How it uses the partners: Jev makes every judgement call (does this need you, is this money owed, does a watched page match, did your own words ask for this action). Pinecone holds memory, one namespace per source, so "disconnect and forget" deletes a whole namespace. Box keeps each refund case's evidence, the ledger of everything sent, and the manifest that lets Rewind restore a Sprite checkpoint without sending anything twice. Ollama writes the drafts I review and takes over by itself if the main model provider runs out of credit.

How it uses Sprites: two Sprites per install. The agent sleeps between requests and wakes on a signed QStash tick every 5 minutes; each unit of work holds a Tasks API lease so the Sprite stays awake while it works; every deploy saves a checkpoint. Code from your repos runs on a second, locked-down Sprite with no GitHub or mail access, and the agent opens the pull request only after you approve the diff.

Anyone can run their own with one command on a Mac: curl -fsSL https://rusuban.xyz/install.sh | sh. Docs: https://rusuban.xyz/docs

---

## Deliverables

| Item | Status |
| --- | --- |
| Agent on a Sprite with at least one Sprites connector | Live: rusuban-agent and rusuban-workshop, 12 connectors |
| Link to the code | Public: https://github.com/Blockchain-Oracle/rusuban |
| Link to the demo | https://rusuban.xyz/demo: the real app in 11 screens and the live feed; the film joins it when recorded ([script](demo-script.md)) |
| Public post tagging @flydotio, with a short demo | Draft in [post.md](post.md); you post it |
| The form | Text above; you submit it |
| Web app, Rusuban Cloud trials, Android APK, docs | Live |
| Mac app (Apple silicon) | On https://rusuban.xyz/download, signed and notarized by Apple |
| iPhone TestFlight public link | Waiting on Apple's beta review |
