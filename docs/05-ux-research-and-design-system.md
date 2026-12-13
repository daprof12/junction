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

| Token | Light | Dark | Use |
|---|---|---|---|
| bg | #F6F7F5 | #0F1411 | Page |
| surface | #FFFFFF | #19211C | Cards, sheets |
| text | #14201A | #EEF3EF | Body |
| muted | #55645B | #A8B6AD | Secondary |
| primary | #0B6B45 | #35C588 | Main action |
| on-primary | #FFFFFF | #06130D | Text on primary |
| danger | #B3261E | #FF8A80 | SOS, errors |
| warning | #8A5A00 | #FFC857 | Range, delays |

- Type: system font; 14 / 16 / 20 / 24 / 32 px; line height 1.45; money in tabular numbers.
- Space: 4 px base (4, 8, 12, 16, 24, 32). Radius 12 (controls), 20 (sheets).
- Motion: 150 to 250 ms; off when the user asks for reduced motion.
- Contrast: check every pair at 4.5:1 in the accessibility audit. Colour never carries meaning alone.

## 5. Components

Primary button, secondary button, destructive button, bottom sheet, place field, ride option card (class, operator, ETA, price, EV tag), price stepper, status banner, PIN display, PIN entry, offer card with countdown, money breakdown table, safety button, toast, empty state, offline banner.

Each component is specified with: default, pressed, focus-visible, disabled, loading, error.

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
