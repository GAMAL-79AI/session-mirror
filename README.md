# Session Mirror

**See your session the way your client heard it.**

![Session Mirror: drop in a coaching session, see the shape of it, privately](docs/demo.gif)

<sub>30-second demo · [watch the full-quality video](docs/demo.mp4)</sub>

Drop in a recording of a coaching session. Session Mirror shows you:

- **Talk balance:** how much you talked and how much your client did
- **Your questions:** open and closed, how many per ten minutes, and when you asked several at once
- **Space:** how long you let silence breathe after your client spoke, and the moments you may have come in too soon
- **Advice:** every time you told instead of asked
- **Your client, in their own words:** what they said they will do, the feeling words they used, how they spoke about themselves, and where they opened up most
- **One thing to try next time,** tied to the exact moment
- **Session notes,** written by an AI model that runs on your device

Every number links to the moment in the recording, so you can listen and check it.

![The mirror after a sample session: timeline, talk balance, questions, silence and advice](docs/results.png)

**[Try it →](https://gamal-79ai.github.io/session-mirror/)** There's a sample session, so you can see it without a recording of your own.

## Private by design

Coaching sessions are private, and many coaches can't upload a client's words to someone else's server. So nothing is uploaded:

| Step | Model | Where it runs |
|---|---|---|
| Listening | Whisper (base, or small for more accuracy) via [Transformers.js](https://github.com/huggingface/transformers.js) | In your browser, on your graphics chip (WebGPU) where it can |
| Telling voices apart | WeSpeaker voice fingerprints (the voice model inside pyannote), grouped into two voices | In your browser |
| The mirror | Plain, readable rules in [`src/analyze.js`](src/analyze.js) | In your browser |
| Session notes | Chrome's built-in AI where it is ready, otherwise Qwen 3.5 (2B) via [WebLLM](https://github.com/mlc-ai/web-llm) | In your browser |

The models download once from Hugging Face and the WebLLM model library, and your browser keeps them. After that it works offline. There is no account, no server, no tracking and no cost.

## What you need

- A laptop or desktop with **Chrome or Edge** (WebGPU). Other browsers fall back to the processor: it works, but slowly. Session notes need WebGPU.
- About **300 MB** the first time for listening, and **about 1.3 GB** more if you want AI session notes.
- An **English** recording of two people. Sessions up to about 90 minutes.

## Honest limits

- Telling voices apart works best when the two voices differ clearly and people don't talk over each other. The person who asks more questions is marked as the coach; one tap swaps them.
- "Open" and "closed" questions are judged by their first words ("what", "how" versus "do you", "is it"). It is a rule, not a judgement, and every school of coaching has its own view.
- "Possible interruptions" are moments you started speaking right after an unfinished sentence. Timings from speech models are close, not exact.
- Session notes come from a small model. Read them before you keep them. On a laptop with built-in graphics, writing them takes a few minutes.

It is a mirror, not a judge.

## Consent

Only review sessions your client agreed to have recorded. The page asks you to confirm this before you choose a file.

## Run it yourself

There's nothing to install or build:

```sh
python -m http.server 8080
# open http://localhost:8080
node tests/analyze.test.mjs   # tests for the analysis rules
```

## Contributing

Ideas we would love: more languages, a mode for group sessions, ICF competency markers, a mirror for teachers and podcasters. Keep it private: nothing may leave the device.

## License

MIT. Made by [79 Elements](https://79elements.com), the studio that turns your expertise into a complete, tested app.
