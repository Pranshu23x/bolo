# Bolo: बोलिए, काम हो जाएगा

**Speak in your own language and Bolo does the web task for you, including filling forms.** It's built for people who find typing, small screens and English-only portals hard: elderly people, blind and low-vision users, people with low literacy, and anyone more at home in Hindi, Telugu, Tamil or another Indian language than in a web form.

> Track: **Public infrastructure and civic services** (also Everyday access for all) · Scaler × Wispr "India Runs on Voice", Round 2

![Bolo filling an old-age pension form from a spoken Hindi request](demo/bolo-demo.gif)

*Spoken Hindi request → Bolo fills a 4-step pension form, asking for missing details, the captcha and the OTP → reads the form back from the page → submits only after a spoken "हाँ" → reads the application number letter by letter.* Full video with sound: [`demo/bolo-demo.mp4`](demo/bolo-demo.mp4). Narrated 3-minute demo: [`demo/bolo-youtube.mp4`](demo/bolo-youtube.mp4). Pitch deck: [`docs/Bolo-pitch-deck.pdf`](docs/Bolo-pitch-deck.pdf).

**On a real website:** a spoken Hindi question answered from Hindi Wikipedia ([`demo/bolo-demo-wikipedia.mp4`](demo/bolo-demo-wikipedia.mp4)):

![Bolo answering a spoken Hindi question from Hindi Wikipedia](demo/bolo-demo-wikipedia.gif)

## The problem
Government services moved online, but the forms didn't get easier. Rural citizens rely on cyber cafés and Common Service Centre operators to fill online forms, and often pay informal fees for it. Most portals are in English or Hindi only. Blind users face page after page of unlabelled fields. One mistyped digit in a PIN code can sink an application, and the applicant may never find out why.

## What Bolo does (the core flow)
1. You press one key (or nothing, in hands-free mode) and say, for example: *"मेरे लिए वृद्धावस्था पेंशन का फ़ॉर्म भर दो"* ("fill the old-age pension form for me").
2. Bolo opens the portal and fills it, page by page, saying each step aloud. It asks you in your language for anything it doesn't know.
3. **Captcha and OTP are human-only.** Bolo asks you to read them out. The code refuses to type them unless you just said them.
4. **Before submitting, Bolo reads the form back *from the page itself*.** If the site silently changed a value, Bolo puts the user's value back, checks the page again, and tells the user what happened, all in code rather than left to the model. The demo portal has exactly this bug: it swaps two digits of the PIN code.
5. **Bolo never makes up your details.** Any number it types (Aadhaar, mobile, bank account, PIN code) must be something you actually said. The code refuses anything else and makes the agent ask you.
6. **Nothing is submitted without your spoken "हाँ / yes".** This covers clicking Submit and also pressing Enter in a filled form. "नहीं / no" stops it, and an unclear answer gets asked again.
7. **The reference number is read out by code,** letter by letter and twice, so a model can never mangle it.

### Accessibility (blind and low-vision mode)
- **Hands-free conversation:** it listens, acts, speaks and listens again, so there's no need to see the screen.
- **Sound cues:** a rising tone means "I'm listening" and a falling tone means "got it".
- **Spoken commands, handled in code so they work even mid-task:** "रुको / stop", "दोबारा बोलो / repeat", "मैं कहाँ हूँ / where am I", "मदद / help", "धीरे बोलो / slower", "तेज़ बोलो / faster".
- **Keyboard:** `Alt+Shift+B` opens Bolo from any page and `Alt+Shift+M` toggles the mic. In the panel: `Space` talk/pause, `Esc` stop, `R` repeat, `Y`/`N` yes/no.
- **Screen readers:** status changes are announced, there's a skip link, focus rings, and a large-text high-contrast mode.
- Sensitive numbers (Aadhaar, bank account) are masked when read aloud.

## Architecture
```
 mic ─► recorder (stops when you stop talking) ─► speech-to-text ─┐  Sarvam Saaras → Groq Whisper → browser
                                                                  ▼
            code-level commands (stop / repeat / yes / no …)  ◄── transcript
                                                                  ▼
                 LLM with tools (Groq gpt-oss-120b; OpenRouter fallback)
                                                                  ▼
  browser tools: snapshot · click · fill_form · type · select · scroll · ask_user   (Chrome extension, real clicks via CDP)
                                                                  ▼
  safety layer (in code, not the prompt): human-only captcha/OTP · read-back from the page · spoken yes before submit
                                                                  ▼
            text-to-speech in the user's language ─► speaker      Sarvam Bulbul → ElevenLabs → browser voice
```

## Run it
1. **Start the demo portal:** `docker compose up`, or without Docker `npm run portal`. It runs at http://localhost:8080.
2. **Load the extension:** open `chrome://extensions`, turn on Developer mode, click **Load unpacked**, and choose the `extension/` folder.
3. Open Bolo with `Alt+Shift+B` or the toolbar icon, go to **Settings**, paste your keys and save. The first time, allow the microphone in the tab that opens.
4. Open http://localhost:8080 and say: *"पेंशन का फ़ॉर्म भर दो"*.

The repository contains no secret keys. The extension starts without any. Keys are pasted into the extension's Settings and stay in that browser profile only.

## API keys
| Key | Needed? | Used for | Get it |
|---|---|---|---|
| `GROQ_API_KEY` | **Required** for the agent | The brain (gpt-oss-120b with tool calling), plus Whisper speech-to-text if there's no Sarvam key | console.groq.com/keys |
| `SARVAM_API_KEY` | Recommended | Best speech-to-text for 22 Indian languages (auto-detects the language), and the Bulbul voice for 11 languages | dashboard.sarvam.ai |
| `ELEVENLABS_API_KEY` | Optional | Alternative voice (eleven_flash_v2_5 / eleven_v3) | elevenlabs.io |
| `OPENROUTER_API_KEY` | Optional | Fallback brain if Groq rate-limits | openrouter.ai/keys |

**Every layer falls back automatically.** If a provider runs out of credits or rejects the key, Bolo moves to the next one for the rest of the session instead of failing:
- Ears: Sarvam, then Groq Whisper, then the browser recogniser.
- Voice: Sarvam, then ElevenLabs, then the browser voice.
- Brain: Groq gpt-oss-120b, then Sarvam 105B, then Groq Qwen 3.8, then Groq gpt-oss-20b, then OpenRouter.

With **no voice keys at all**, Bolo uses the browser's built-in speech recognition and voice. The browser recogniser only works in Google Chrome, not Chromium.

## Tests
`npm install`, then:
- `npm run test:safety`: **no keys needed.** 29 end-to-end checks in a real Chromium:
  - no made-up numbers
  - human-only captcha and OTP
  - read-back catching and restoring the swapped PIN code
  - the user being told about the change
  - masked Aadhaar and bank numbers
  - spoken yes, no and unclear answers
  - Enter-key submits being gated
  - memory resetting on reload
  - stop
- `node tests/e2e.mjs voice`: the real Sarvam and ElevenLabs voices in Hindi, Telugu, Tamil and Bengali, with no silent fallback.
- `node tests/e2e.mjs real`: **live websites**, spoken requests, read-only. The report goes to `test-results/real-sites.md`.
- `node scripts/record-demo.mjs`: records the README demo on a **real website** if it can. It tries IRCTC train search three times, then the India Post PIN finder twice (both read-only; nothing is booked or submitted), and falls back to the Demo Seva pension form. Output: `demo/bolo-demo.mp4` (both voices and captions) and `demo/bolo-demo.gif`. Run a single scenario with `node tests/demo.mjs irctc|indiapost|pension`.
- `node tests/e2e.mjs mic`: the real microphone path. It feeds a fake mic with spoken audio, then runs the recorder and Sarvam/Groq speech-to-text. Needs a Sarvam or Groq key.
- `npm run test:agent`: the full agent. A spoken Hindi request fills and submits the pension form, while a simulated user answers questions, reads the captcha and OTP, and says yes. Needs `GROQ_API_KEY`, and also `SARVAM_API_KEY` for spoken input. It writes a transcript, screenshot and video to `test-results/`.

Tests read keys from `.env.local` (see `.env.example`) and never print them.

## Tested on real websites (spoken requests, nothing submitted)
| Request | Result |
|---|---|
| Hindi: "विकिपीडिया खोलो और कल्पना चावला के बारे में पढ़कर बताओ कि वो कहाँ पैदा हुई थीं" (open Wikipedia; where was Kalpana Chawla born?) | ✅ "करनाल, हरियाणा… 17 मार्च 1962" (Karnal, Haryana… 17 March 1962), answered in Hindi |
| Telugu: "వికీపీడియాలో చార్మినార్ గురించి వెతికి, అది ఎప్పుడు కట్టారో చెప్పు" (search Wikipedia for Charminar; when was it built?) | ✅ "1591", answered in Telugu |
| English: "Open the BBC News India page and read me the top headline" | ✅ Read out the actual top headline |
| Hindi: find old-age pension schemes on myscheme.gov.in | ❌ The site's filter wizard defeats the agent. Bolo says honestly that it couldn't find them (no made-up answer) and suggests a manual search |
| Hindi: IRCTC train search, New Delhi to Patna (tried 6 times) | ❌ IRCTC's language-selection screen keeps coming back for the automated browser. Bolo reports it honestly. In one run it filled From/To/date correctly before the search step |
| Hindi: India Post PIN-code finder (tried 4 times) | ❌ Blocked by the site's captcha. In one run the model *guessed* a PIN code instead of reading it; Bolo's prompt now forbids guessing, and that run was rejected as a demo |

## Known limitations
- **Free tiers are small.** Groq allows 8K tokens per minute per model and has a daily cap. Sarvam credits run out. A full form takes about 30 to 40 model calls, so heavy testing can exhaust a day's quota, and Bolo then continues on smaller models, which are slower and less reliable. A paid tier or an OpenRouter key fixes this.
- **Complex single-page sites** (myScheme's filter wizard, IRCTC's popups) and captcha-heavy sites (India Post) are still hard for the agent. That's why the form-filling demo uses the practice portal, while the real-site demo is a read-only Wikipedia task.
- **Read-only real sites only:** we did not submit anything on a real government portal. The submit flow is shown on the fictional Demo Seva Portal.

## What it depends on
- Groq (LLM and Whisper), Sarvam (Indian-language speech), optionally ElevenLabs and OpenRouter.
- Chrome 116+ (side panel, `chrome.debugger` for real clicks).
- Portals that render as normal web pages. Captchas and OTPs are deliberately left to the human.
