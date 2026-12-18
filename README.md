<p align="center">
  <img src="docs/readme/hero.svg" width="100%" alt="MatMind: your jiu-jitsu, as a metro map. The two strokes of the logo run on and become the lines of a map, and a small train rides from Half Guard to Single Leg X to Back Control.">
</p>

<h1 align="center">Positions are stations.<br>Techniques are the lines between them.</h1>

<p align="center">
  Write down what you learned while you're still sweating.
  MatMind shows you where it fits, then asks you about it before it fades.
</p>

<p align="center">
  <a href="#get-your-own-copy"><img src="docs/readme/button-get.webp" height="60" alt="Get your own copy"></a>
</p>

<p align="center">
  Works offline at the gym&nbsp;· No ads, no analytics&nbsp;· Take your notes with you any time
</p>

## You drilled it Tuesday. It's gone by Friday.

You paid for the class. You nodded at the details. Three days later you're in half guard and your mind is blank: which grip? Which hip?

MatMind is for the days in between. Write it down, see where it fits, get asked again.

## One line, four stops

### 1. Capture: get it out of your head

![Two phone screens. Left, two rough lines typed after class. Right, what comes back: a new card, Body Lock Pass, filed under Half Guard Top with three clean steps, waiting for a yes.](docs/readme/stop-1-capture.webp)

Three messy lines before you shower. No signal? It saves anyway. Later, AI turns the mess into clean steps, in your own words, and suggests where they go. Nothing changes until you say yes.

### 2. Map: see your whole game

![The whole game as a metro map, thirteen positions joined by coloured lines. Beside it, Single Leg X opened on a phone: its sweeps, its ankle lock and its back take, each with the position it leads to.](docs/readme/stop-2-map.webp)

Every kind of move has its own colour. Tap a position and its sweeps, passes and back takes open up, each with the place it leads to. Stops fill as you learn and fade as you forget, so the holes in your game have nowhere to hide.

### 3. Recall: answer before you look

![Three phone screens. Today, with the week's three positions and 18 cards to review. Then a situation: in single leg X, the sweep stalls and they twist to face the mat, what do you do? Then the answer, Deep X Back Take, with its steps and a grade from 0 to 5.](docs/readme/stop-3-recall.webp)

You get the situation, not the name: the sweep stalls and they twist to face the mat. What do you do? What you know comes back later. What you missed comes back tomorrow.

### 4. Rehearse: drill with your eyes closed

![Four phone screens of one guided session, each with a countdown ring in its own colour and one line to follow. Close your eyes, you're on the mat. The angle changes, you feel the leverage click in. Stay calm, pressure is information. Every defense they make is a gift.](docs/readme/stop-4-rehearse.webp)

Five minutes on the sofa. Feel the grips, walk the steps, meet resistance, chain the next attack. Then grade what you remember, and it counts as a review.

## Also on board

![Three phone screens. The week's conditioning around classes, with today's session ready to start. A HIIT timer at 0:12 on a sprawl. A rules quiz on knee reaping, answered wrong, with the right answer explained.](docs/readme/aboard.webp)

- **Off the mat.** Runs, HIIT and strength fitted around your classes, with a timer that beeps, buzzes and shows what's next.
- **The rules.** Can I do that at my belt? IBJJF, ADCC and Grappling Industries, with a quiz and the rulebook reference behind every answer.
- **Competition day.** A countdown, a checklist, your game plan and your margin under the weight limit.
- **Search.** Type "slx" and it finds Single Leg X. Type "knee cut" and it finds the Knee Slide.

## Why it sticks

- **Being asked beats rereading.** A week later, students who had been quizzed on a text remembered 61% of it. Those who kept rereading it remembered 40%. ([Roediger & Karpicke, 2006](https://pubmed.ncbi.nlm.nih.gov/16507066/))
- **Gaps beat cramming.** In a review covering 317 experiments, people remembered 47% of what they had studied with breaks in between, and 37% of what they had studied in one go. ([Cepeda et al., 2006](https://pubmed.ncbi.nlm.nih.gov/16719566/))
- **Imagined reps count.** Mental practice on top of physical practice works better than physical practice alone. ([Simonsmeier et al., 2021](https://pub.uni-bielefeld.de/record/2943784))

Those studies used texts, word lists and other sports, not jiu-jitsu. And no app replaces the mat.

## Get your own copy

MatMind runs on your own Cloudflare account, so your notes stay with you. You need a computer with [Node](https://nodejs.org) 20.19 or newer and a [free Cloudflare account](https://dash.cloudflare.com/sign-up). In the first line, replace `OWNER` with the GitHub account this repository lives under.

```bash
git clone https://github.com/OWNER/matmind-app.git && cd matmind-app
npm install
npx wrangler login
npx wrangler d1 create matmind --update-config=false  # its id goes in wrangler.jsonc
npx wrangler d1 migrations apply matmind --remote     # creates the empty tables
npm run deploy                                        # prints your app's address
npx wrangler secret put AUTH_TOKEN                    # a recovery key: openssl rand -hex 24
npx wrangler secret put ANTHROPIC_API_KEY             # optional, turns the AI on
```

Then, on your phone:

1. Open the address the deploy printed.
2. Enter your recovery key and choose a password.
3. In the browser's menu, tap **Add to Home screen**.

It starts empty. After your next class, you put the first station on the map.

> [!NOTE]
> Two things are set in the code, not in the app: the training days (Mon, Wed, Thu and Sat, in `src/shared/constants.ts`) and when a review day ends (midnight in Paris, in `src/shared/day.ts`).

## Questions

**Does it come with techniques?**
No. It holds what your coach shows you, in your words. The rules and the conditioning plan are built in.

**Do I need the AI?**
No. Without it you file your notes by hand and grade your answers on your own. The map, the reviews, the rehearsals and the rules don't need it.

**What does it cost?**
The app is free and made to fit Cloudflare's free plan. The AI runs on your own Anthropic key: about $1.50 a month for three classes a week, by my estimate.

**Does it work on iPhone?**
It's built for Android and tested there. It also runs on a computer. Nobody has tested it on an iPhone yet.

**Is it in the app stores?**
No. It installs from your browser, gets its own icon and opens without signal, like any other app.

**Who can read my notes?**
You, with your password. If you turn the AI on, the notes it works on are sent to Anthropic.

**Can I leave?**
Any time. One tap in Settings downloads your notes, your cards and your conditioning log as plain text files. Your review history isn't in there.

## Under the hood

One Cloudflare Worker, one small database, and a full copy on every device, so a dead signal doesn't stop you. React 19, strict TypeScript, Hono, D1, Dexie and React Flow, with Claude for the AI.

- [**The guide**](docs/GUIDE.md): every screen, development and releases.
- [**The spec**](docs/SPEC.md): the contract the tests hold the code to.

## Licence

Free for personal use, and for charities, schools and public bodies, under the [PolyForm Noncommercial License 1.0.0](https://polyformproject.org/licenses/noncommercial/1.0.0). Making money with it (selling it, hosting it for pay, running it for a gym or for paid coaching) needs permission first: open an issue to ask.

---

<p align="center">
  <sub>Built between classes. The pictures show the real app, with demo data.<br>
  Not affiliated with the IBJJF, ADCC or Grappling Industries.</sub>
</p>
