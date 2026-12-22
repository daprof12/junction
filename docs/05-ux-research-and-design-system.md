# UX research and design system

## 1. Honest status

No riders or drivers have been interviewed. Personas and journeys are **hypotheses** from desk research. A design is only human-centred once real people have tested it (ISO 9241-210 loop: understand, specify, design, evaluate). Section 2 is how to get there.

## 2. Research plan (phase 0 and ongoing)

| Study | People | Question | Pass bar |
|---|---|---|---|
| Contextual interviews | 20 drivers, 20 riders, Abuja and Lagos, mix of age, gender, keke, EV | Why switch apps? What breaks trust? | Themes saturate |
| Ride-along | 8 driver shifts | Real use while working, glare, noise, data drops | List of blockers |
| Price concept test | 30 riders | Upfront vs bounded offer | Preference and comprehension |
| Usability test, prototype | 5 per round, 3 rounds | Can they book, verify, pay, get help? | 90% task success, SUS 75+ |
| Offer card test | 10 drivers, simulator | Read net pay and pickup at a glance | Under 2 s |
| Accessibility audit | Screen reader and low-vision users | WCAG 2.2 AA | No critical issues |
| Pilot diary | 30 users, 4 weeks | Retention and pain | Trend metrics |

Include women riders and drivers in safety research. Pay participants. Get consent and delete recordings on schedule.

## 3. Principles

1. **Say the money plainly.** Riders see the total; drivers see net and every deduction.
2. **One main action per screen.** Thumb zone, bottom of screen.
3. **Glanceable while driving.** Big numbers, few words, sound plus vibration.
4. **Never trap the user.** Cancel, help and SOS are always reachable.
5. **Work on bad networks.** Show the last known state and retry quietly.
6. **Say which company is serving you.** Source and operator are always visible.
7. **No dark patterns.** No fake scarcity, no pre-ticked extras, no punishing wording for declining.
8. **Speak like a person.** "Your driver is 4 minutes away", not "ETA: 4".

## 4. Tokens

The home screen is the source: ink, one lime accent, soft grey tiles and hairlines. Live reference: /design. The values live at the top of apps/web/styles.css.

| Token | Light | Dark | Use |
|---|---|---|---|
| bg, surface | #FFFFFF | #0D1210, #141B17 | Page, sheets |
| fill | #F2F4F3 | #1C2521 | Inputs, grey buttons, icon tiles |
| line | #E6EAE8 | #252F2A | Hairlines |
| text | #0E1512 | #F1F5F3 | Words, selected state |
| muted | #5D6A64 | #A5B2AB | Secondary words |
| accent / on-accent | #C6F432 / #0E1512 | same | The one main action, current tab, brand |
| tint | #F3FCD6 | #232E14 | Chosen option, tags |
| panel | #0E1512 | #1C2521 | Brand mark, earnings |
| danger | #B3261E | #FF8A80 | Cancel, reject, errors |
| emergency | #B3261E | same | SOS, hang up (white text) |
| warning, star | #8A5A00, #D18F00 | #FFC857, #F2B01E | Delays, ratings |

- Type: the platform's own UI face (Segoe UI Variable, SF, Roboto); 13 / 15 / 18 / 24 / 28 / 40 px; tight tracking on headings; money in tabular numbers.
- Space: 4 px base. Radius 8 (small), 12 (controls), 14 (tiles), 20 (sheets), pill.
- Separate with space and hairlines. A box or shadow means something floats above the page.
- Passenger screens are map first, with the controls in a sheet over it.
- Icons: our own, 24 px grid, 1.8 stroke (apps/web/icons.js). No emoji as icons.
- Motion: 100 to 250 ms; off when the user asks for reduced motion.
- Colour never carries meaning alone.

### Rules that stop colour clashes

1. No colour outside the tokens (car paint in car.js is the exception: it is the colour of a real car).
2. One rule paints every button. A kind sets only --btn-bg, --btn-fg and --btn-hover.
3. Lime is for the main action and "you are here". Selected choices are ink. Lime is never used for words on a light page.
4. Red means danger or emergency, nothing else.
5. apps/server/test/design.test.js checks rules 1 and 2 and the contrast (4.5:1) of the text pairs in both themes.

## 5. Components

| Component | Markup | Notes |
|---|---|---|
| Primary button | class primary | One per screen |
| Default button | button | Everything else |
| Danger button | class danger | Red outline |
| SOS | class sos | Solid red, never collapsed |
| Text button | class link | Underlined |
| Call actions | .actions > .action (.primary, .danger) | Icon over label |
| Segmented control, chips, tabs | .segment, .chips .chip, .tabs | Selected is ink |
| Ride option | .option[aria-pressed] | Tint and ink edge when chosen |
| List row | .roles a | Icon tile, title, one line, chevron |
| Rows, badges, tags | .row, .badge, .tag | |
| Earnings panel | .hero | |
| App bar | .appbar | Logo mark and page name, on every page that is not map first |
| Number tiles | .stats (common.js stats) | Headline counts; .alert turns the number red |
| Panel | .panel (common.js panel) | Title, count, cards divided by hairlines |
| Empty state | .empty (common.js empty) | Says what will appear here |
| Board | .board | Panels side by side on wide screens, one column on phones |

Back-office pages (operations, companies, partners, service partners) are up to 1040px wide and built from these.

| Question | dialog.ask (confirm.js) | Mark, title, facts, reasons, two buttons. Rises from the bottom on a phone |
| Note | .toast (common.js toast) | What was saved, for about four seconds |
| No connection | .offline | Thin bar at the top |
| Two stops | .legs | From and to, joined by a line |

Loading shows grey shapes (`skeleton`), errors show next to what caused them, and all motion stops for people who ask their device to reduce it.

**Wide screens and phones held sideways:** the passenger and driver maps fill the screen and everything else sits in a panel on the left.

## 6. Content and language

- Launch in plain English; add Nigerian Pidgin, Hausa, Yoruba and Igbo with native reviewers, not machine output alone.
- Errors say what happened and what to do next.
- Numbers: ₦2,500 (no kobo unless non-zero). Time: "4 min".
- Landmarks matter: allow "opposite the blue filling station" notes on pickup.

## Motion and map (implemented)

- Motion explains a change: new cards rise in (0.35 s), the camera eases to what the user is waiting for, vehicles glide between positions.
- Waiting is never silent: radar pulse, answer timer, activity log and a five-step progress bar.
- Filters are chips above the map; vehicles that do not match fade instead of vanishing.
- Reduced-motion setting turns animation off. Vehicles are focusable and labelled; the count and nearest distance are also given as text.
- Still to do: screen-reader and contrast testing, usability tests with riders and drivers in Nigeria, low-end phone performance.
