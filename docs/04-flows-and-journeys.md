# Process flows, user journeys and screens

## 1. Rider books a ride (all connected supply)

```mermaid
sequenceDiagram
  participant R as Rider app
  participant C as Core
  participant P as Partner platform
  participant D as Driver app
  R->>C: quote(pickup, dropoff)
  C->>P: search (signed)
  P-->>C: offers with price and ETA
  C-->>R: one ranked list
  R->>C: order(quote, choice, idempotency key)
  alt our driver pool
    C->>D: offer (15 s)
    D-->>C: accept
  else partner fulfils
    C->>P: confirm
    P-->>C: driver assigned
  end
  C-->>R: driver, plate, PIN, ETA
  D->>C: arrived, start(PIN), complete
  C->>C: ledger split
  C-->>R: receipt
```

## 2. Partner sends us an order (they need a driver)

```mermaid
sequenceDiagram
  participant P as Partner
  participant C as Core
  participant D as Driver
  P->>C: POST /partner/orders (signed, partnerRef)
  C->>C: verify, price check, dedupe on partnerRef
  C->>D: offer, source shown
  D-->>C: accept
  C-->>P: status webhooks
  C->>C: settlement: driver, partner, network fee
```

## 3. Dispatch

```mermaid
flowchart TD
  A[Order SEARCHING] --> B[Find online drivers near pickup]
  B --> C{Verified, free, right class,<br/>EV range ok?}
  C -- none --> D[Widen radius 2, 4, 8 km]
  D --> B
  C -- yes --> E[Score and sort]
  E --> F[Offer to top driver, lock driver]
  F --> G{Reply in 15 s?}
  G -- accept --> H[ACCEPTED, locks kept]
  G -- decline or timeout --> I[Release lock, next driver]
  I --> E
  D -- 120 s without accept --> J[NO_DRIVER, suggest another class]
```

## 4. Driver onboarding

```mermaid
flowchart LR
  S[Phone and code] --> I[Identity: NIN, selfie liveness]
  I --> L[Licence, LASDRI or state badge]
  L --> V[Vehicle papers, insurance, photos]
  V --> R{Review}
  R -- pass --> T[Safety training] --> O[Can go online]
  R -- fail --> F[Reason shown, resubmit]
```

The diagram above is the target. In the prototype the driver first chooses how to join, and the form changes to match:

| Choice | Asked at sign-up | Offers listed | Steps shown until they can drive |
|---|---|---|---|
| My own car | Name, licence, NIN, emergency contact, car details, fleet (optional) | None | Send documents and car papers, identity check |
| A company car | Name, licence, NIN, emergency contact, years driving, home address, guarantor, staff number (optional) | Salary, commission, other | Documents, identity check, company gives a car, car papers and insurance |
| Drive to own | The same, without staff number | Drive to own | As above, with the deposit paid to the company |
| Rent to drive | The same, without staff number | Rent to drive | As above, with the deposit paid to the company |

- Sign-up is in steps: how to drive, vehicle type (with a picture of each), then either your own car (photo and video previewed before sending) or a company car, then about you, then a check.
- A company car is listed with the name of the company that owns it. Choosing it shows its photos and video, and that company's offers. Companies add up to 4 photos and 1 video per car under Vehicles; these are not reviewed by Junction.
- The last three apply to the chosen offer at sign-up. The company (or our fleet team, for cars we manage) approves once Junction has checked the driver.
- If refused, the driver picks another offer under Work plans, or adds their own car under Account, which switches them to that route.
- Operations and the company applied to see the home address and guarantor. They are removed when the account is deleted.
- Not built: contacting the guarantor to confirm, and collecting the deposit (the company approving records it as received).

### Cars on the map (implemented)

Each car is a 3D model that turns with the road (`cargl.js`; browsers without WebGL get a flat drawing). The model name picks the shape: sedan, hatchback, SUV, pickup, van, truck, keke or motorbike. Its livery says who looks after it:

| Car | Colour and mark on the map |
|---|---|
| Managed by Junction, or supplied by a car dealer | Junction lime with J |
| Fleet company or connected partner | The company's own colour, with its logo or initials |
| Driver with their own car | The car's own colour, no mark |

A company owner sets the colour, logo and style under Settings once the company is verified; a partner app does the same under **Your brand**. The styles are full colour, two tone, stripe and door badge. The preview turns when dragged. Branded cars also carry a roof sign and their number plate. In the demo, two demo cars stand in for managed cars.

While a request waits, the driver’s phone rings and vibrates until they answer or the 15 seconds end. They can switch this off under **How you work**. The request shows the passenger’s first name and rating, or “New passenger” when no driver has rated them yet.

Tapping a car opens a card with the vehicle, distance, features, price to the current destination and **Book this car**. That driver is asked first; if they do not accept, the next nearest driver is asked. Shared rides and deliveries cannot be booked from the card: it leads to their own steps.

## 5. Cancellation, safety, payment, dispute

| Flow | Rule |
|---|---|
| Rider cancels before acceptance | Free |
| Rider cancels more than 2 min after acceptance | Small published fee, paid to driver |
| Driver cancels | Order returns to search; counts toward reliability |
| Rider no-show | Driver waits 5 min from arrival, then may cancel with fee |
| SOS | Incident, emergency number 112 shown, safety agent calls the passenger or driver, then calls or texts their emergency contact (and a driver's guarantor) and records whether they answered, trip evidence frozen |
| Cash trip | Driver confirms cash received; platform fee recorded as driver receivable |
| Digital trip | Provider splits at source; our system records, never holds |
| Fare dispute | Show agreed fare, route, timeline; refund through provider |

## 6. User journeys

### Rider: Ada, airport to home

| Stage | Doing | Feeling | Risk | Design answer |
|---|---|---|---|---|
| Need | Opens app at arrivals | Tired | Slow start | Destination is the first thing on screen |
| Compare | Sees cars from several operators | Doubtful | Choice overload | Three best first, "why" label |
| Commit | Books at a shown price | Cautious | Price change | "Price locked" badge |
| Wait | Watches the driver | Anxious | Cancellation | Auto rematch, honest ETA |
| Ride | Gives PIN | Safer | Wrong car | Plate large, PIN check |
| Pay | Cash or transfer | Neutral | Change and disputes | Exact amount, itemised receipt |

### Driver: Musa, a working day

| Stage | Doing | Feeling | Risk | Design answer |
|---|---|---|---|---|
| Start | Goes online | Hopeful | No orders | Demand map, one inbox |
| Offer | Sees card for 15 s | Rushed | Reading while driving | Big net pay, pickup time, one-tap, sound |
| Pickup | Navigates | Focused | Rider not there | Call masked number, wait timer |
| Trip | Drives | Calm | Distraction | Minimal screen, no new popups |
| End | Sees net pay | Judging fairness | Hidden deductions | Fare, each deduction, net |

## 7. Screen inventory

**Rider:** splash and language, phone, code, name, permissions, home (map and "Where to?"), search places, pin adjust, ride options, offer-a-price, payment choice, searching, no driver found, driver assigned, driver arrived with PIN, on trip, safety sheet, share trip, receipt, rating, trip history, trip detail and dispute, wallet/payment methods, saved places, profile, settings, help, delete account.

**Driver:** phone and code, document upload steps, review status, home offline, home online, incoming offer, to pickup, arrived, enter PIN, on trip, complete and collect, earnings (day, week), trip detail, payouts, vehicle and battery, documents expiry, safety, help, connected sources, settings.

**Fleet portal:** overview, vehicles, drivers, live map, range and charging, earnings, statements.

**Partner portal:** keys, sandbox, webhook log, orders, settlement statements.

**Admin:** verification queue, live operations, incidents, disputes, pricing and caps per city, partners, audit log.

Every screen needs five states: loading, empty, error, offline, success.

Built in the prototype:

| Who | Screens |
|---|---|
| Rider | Phone and code, address search (streets, areas and landmarks, recent places, current location) and movable pin, home with live map, options, offer a price, searching, no driver, assigned, PIN, on trip, receipt, rating, trip history, trip detail and report, SOS, support, account, profile and saved places, delete account |
| Driver | Phone and code, sign-up, document upload, review status, offline/online, offer, pickup, PIN, trip, completion, rating, trip history, earnings, work plans, bonuses, SOS, support, account, name and vehicle editing, delete account |
| Company | Phone and code, registration, document upload, home, cars, drivers, applications, offers, bonuses, trips, earnings, wallet, Junction service, help and safety, settings, team and roles, activity log. See [company screens](11-fleet-platform.md) |
| Shared ride | Rider: share tab, seat prices, co-passengers, car chat, not-on-the-list alert, trip link, follow-a-trip page. Driver: opt-in, add-passenger request, numbered stops, per-passenger PIN and drop-off |
| Admin | Document review, verification queue, SOS, trip reports, support, live trips and map, pricing, partners (add, keys, testing or live), audit log |
| Partner | Sign-in, setup steps, keys, drivers, statement and CSV, messages |
| Managed fleet | Owner: request and statement. Operations: Fleet tab. Insurer and workshop desk. Driver: My car |

Launch screen and welcome (launch.js, welcome.js): the logo animation plays once each time the app is opened; someone new then sees four screens on the home page, or three on the passenger page. Open `/?welcome` to see them again.

Install (install.js): passenger, driver, owner and operations are four apps, each with its own icon and web manifest. The offer is on the sign-in screen and under Account. Icons are drawn by `apps/web/icons/make.mjs`.

## Asking before it is done (implemented)

One pop-up (`confirm.js`) asks everywhere, on top of whatever is open. It names what will happen, shows the figures, and the safe answer has the focus. The browser's own yes-or-no box is not used anywhere, and a test keeps it that way.

| Who | Asked before |
|---|---|
| Passenger | Booking (from, to, price, how it is paid), cancelling (with a reason and the exact fee now) |
| Driver | Saying they have arrived or ending a trip when the phone is more than 400 m away, ending any trip (what to collect), cancelling (with a reason), applying for or giving back a car, saying money was sent |
| Company | Giving a car to a driver, recording money received, marking a bonus paid, putting a car back on the road, replacing keys |
| Insurer, workshop, partner app | Offers, issuing cover, settling, declining, new keys |
| Operations | Every approval, every payment, balance corrections, prices, fees, commission, roles, reassigning a trip |
| Everyone | Signing out, signing out everywhere, deleting the account, removing the photo |

**SOS is different.** It counts down five seconds and then sends by itself. Someone in danger never has to press twice, and a press by mistake can be taken back.

Cancel reasons, and how far from the drop-off a trip was ended, are shown to operations in the trip details. The other person is not shown the reason.

After an action is saved, a short note says so. While there is no connection a thin bar says so and the app keeps trying.

Not built: choice of language, permissions, wallet, help articles, phone number change, payouts, driver "connected sources" and settings, company live map, charging view.

## Shared ride flow (implemented)

```mermaid
flowchart TD
  A[Rider chooses Share, sees seat price] --> B{Car already going that way with a free seat?}
  B -- yes --> C[Driver asked: add a passenger?]
  B -- no --> D[Free driver who accepts shared rides is asked]
  C -- declined or timed out --> B
  D -- declined or timed out --> B
  C -- accepted --> E[Rider sees who is in the car, chats, shares trip link]
  D -- accepted --> E
  E --> F[Driver follows numbered stops]
  F --> G[Each passenger boards with their own PIN]
  G --> H[Each is dropped, pays own fare, rates]
  B -- nothing in 3 minutes --> I[No driver: not charged]
```

## Wallets and commission (implemented)

Passengers, drivers, companies and private car owners each have a wallet. The wallet page has two buttons, **Add money** and **Withdraw**, each opening a step-by-step pop-up, and a history that can be searched and filtered by type, direction and period.

**Add money:** amount → method (card, bank transfer, USSD or bank account through Paystack, or a manual transfer to our account) → check → pay → receipt. A manual transfer counts only after finance confirms its reference.

**Withdraw:** confirm identity → create a 4-digit PIN → add bank account → amount → confirm with PIN → receipt. The amount is held at once; finance pays it or turns it down.

- **Identity:** the person gives the name and NIN and uploads the slip. Staff with verification rights compare them before any payout. Only the last four digits of the NIN are stored. A business is matched against its verified company name.
- **Name match:** the account name from the bank must agree with the verified name. Order and a missing middle name are allowed; a person needs at least two matching names. Without Paystack the person types the account name, so finance must check it at the bank.
- **PIN:** needed to save or change the account and to withdraw. Five wrong tries lock it for 30 minutes. Finance can reset it, which also removes the saved account.

Passengers can pay by wallet. The booking is refused if the free balance is too low, and the fare is held while the ride is on.

| Who pays us | What | When |
|---|---|---|
| Driver | Platform commission (set under Pricing) | Every completed trip |
| Company or car owner | A share of what they earn from drivers, 5% until finance changes it | Each commission trip, and each rent or instalment payment they record |
| Car owner with a managed fleet | Management fee or placement fee (per agreement) | As the owner statement is worked out; not charged the 5% as well |

On a wallet ride the driver is credited the fare less our commission and any company share, and the company is credited its share. On cash and transfer rides the driver keeps the fare and owes the commission. A changed rate applies to new trips and payments only.

Finance sets the debt limit for drivers, the bank account people pay into, the commission and the limits for adding and withdrawing money, under Settings, Payments.

**Two people for large amounts:** when finance sets an amount under "Ask a second person from", every payout, confirmed payment, recorded payment and correction of that amount or more needs two different team members. Nothing moves on the first approval. A correction or payment that waits is not counted, and the person does not see it. Anyone may turn it down. The first approver cannot finish it, even if the setting is changed afterwards.

**History:** Wallets, Money in and out lists what was decided, by whom, with a CSV download.

This is a ledger of records only. Holding customer balances or moving money in Nigeria needs a licensed payment provider and legal advice. Without Paystack, the full account number is stored for finance to pay; it needs encrypting before real use.

## Assigning a driver by hand (implemented)

On the Live screen, Safety and support staff and administrators can send a waiting trip to a chosen driver, or take an accepted trip that has not started and send it to another. A reason is required and recorded. Only free drivers who meet the normal dispatch rules are listed, and the driver still has to accept. Shared rides are excluded.

## Company order list (implemented)

Each company has a Trips page showing trips its drivers made while holding its cars: driver, plate, areas, distance, fare, status and the company commission. Passenger names and exact addresses are never sent, on screen or through the fleet API. The list holds the latest 200; Earnings counts every trip.

### Paystack (implemented, not yet run against Paystack itself)

**Money in:** the person enters an amount and email and pays on Paystack. The wallet is credited only after the server asks Paystack and the status, amount and currency match. Notifications are signature-checked and then confirmed the same way.

**Money out:** the person confirms a bank account (the bank returns the account name, which must match the name on their NIN). Only Paystack's recipient code and the last four digits are stored. Finance presses **Pay with Paystack**. If Paystack does not answer, the withdrawal stays on hold until checked, so it is not sent twice. A failed transfer returns to the queue; one the bank sends back is credited to the wallet.

**Still to do:** run it with a real test key; confirm webhook event names and the signature against Paystack's documentation (their site blocked automated reading); decide who bears Paystack's fees (today the wallet is credited the full amount and we bear them); add a waiting period or a one-time code before a payout to a newly changed bank account; check NIN and name with an approved verification provider instead of by eye.

## From application to returned deposit (implemented)

```
Driver applies -> Junction checks them -> owner has 3 days
  approve  -> car recorded (odometer, condition, photos) -> driver signs, or says what is wrong
  decline  -> driver told
  silence  -> reminder in the last day -> closed, driver may apply elsewhere
Driver says "I have paid" -> owner confirms -> counted
  refused, or 3 days of silence -> "Ask Junction to look" -> owner's side -> desk decides -> both told why
Contract ends -> car recorded again -> deposit settled -> driver agrees, or asks Junction
```

## Accident in a car we manage (implemented)

1. The driver opens **My car → Report an accident**. The first screen is about people: stop, hazard lights, call 112.
2. They add when, where, what happened, the other side, the police report and photos. If someone is hurt, they are told to go to the police within 24 hours.
3. If the car is not safe, it is parked and the rent stops.
4. The desk files the claim from the report. The insurer asks, inspects and makes an offer.
5. If the car can be repaired, it goes to the workshop. If not, it is written off and the driver's share is explained.

Every step reaches the driver as a message and an alert. The rules are in [11, section 20](11-fleet-platform.md).

## Service visit for a car we manage (implemented)

1. The car's plan says what is nearly due, from the odometer and the date.
2. The visit is booked and the workshop gives a price. The desk approves it.
3. The driver is told where and when, and reminded the day before.
4. The workshop takes the car in, asks before doing extra work, and finishes with photos and an odometer reading.
5. The desk checks the work, and the driver is told the car is ready.
