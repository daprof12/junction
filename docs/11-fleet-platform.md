# Company and car dealer platform

For companies, fleet owners and car dealers who have vehicles but no app. They register, get verified, add vehicles, publish their terms and manage drivers here.

## 1. Who does what

| Role | Can do |
|---|---|
| Company or dealer | Register, add vehicles, publish work plans, approve applicants, assign cars, record payments, keep notes, see drivers' alerts and requests |
| Driver | Sign up, wait for review, read plans, accept terms and apply, see statement, drive |
| Rider | See every free car from every operator, book, get help |
| Junction operations | Verify companies and drivers, handle SOS and support, keep the audit log |

## 2. Flow: from parked car to earning driver

```mermaid
flowchart LR
  A[Dealer registers with CAC number] --> B{Junction review}
  B -- approved --> C[Add vehicles] --> D[Publish work plan]
  E[Driver signs up] --> F{Junction review}
  F -- approved --> G[Reads and accepts terms] --> H[Application]
  D --> G
  H --> I{Company approves and assigns car} --> J[Contract active] --> K[Driver goes online] --> L[Trips, statement, payments]
  L -- own plan paid in full --> M[Vehicle belongs to driver]
```

## 3. Work plans

| Type | What the driver owes | Ends when |
|---|---|---|
| Drive to own | Deposit, then a fixed amount per day or week, up to the total price | Total is paid; vehicle marked as the driver's |
| Rent to drive | Deposit, then a fixed amount per day or week | Either side ends it |
| Commission | A share of each completed fare (at most 40%) | Either side ends it |
| Salary | Nothing; the company records salary paid | Either side ends it |
| Other | Terms in words; no automatic charges | Either side ends it |

Money rules:
- A company plan is a contract between company and driver. It is **separate from** the 10% cap on platform and connected-partner fees, and is shown on its own line before a driver accepts a ride.
- Companies without their own app pay the own-ride platform fee (proposed 8%). Operators connected by the handshake pay the 3% network fee.
- Junction **records** payments. It does not collect or hold money.

## 4. Requirements

| ID | Requirement | Built |
|---|---|---|
| FLT-1 | A company shall be verified before adding vehicles or plans | Yes |
| FLT-2 | A driver shall be verified before going online or being assigned a car | Yes (review step; no real identity check) |
| FLT-3 | Plan terms shall be frozen when the driver accepts them | Yes |
| FLT-4 | A driver shall have at most one active contract; a vehicle one driver | Yes |
| FLT-5 | A payment reference shall be counted once | Yes |
| FLT-6 | Drive-to-own payments shall not exceed the total price | Yes |
| FLT-7 | A company shall see only its own drivers, vehicles, requests and alerts | Yes |
| FLT-8 | Ending a contract shall take the driver offline and free the car | Yes |
| FLT-9 | Riders shall see free cars from all operators, with positions blurred and no identities | Yes |
| FLT-10 | SOS shall reach operations and the driver's company | Yes (on screen only) |
| FLT-11 | Emergency words to the assistant shall get the 112 message without calling the AI | Yes (English keywords) |
| FLT-12 | The assistant shall only explain, never change records | Yes |
| FLT-13 | Drivers shall say what they paid, and pass a refused or unanswered payment to the desk | Yes |
| FLT-14 | Company staff shall have separate logins and roles | No |
| FLT-15 | Phone OTP for riders; NIN, licence, liveness and CAC checks through licensed vendors | No |
| FLT-16 | Document uploads with expiry reminders | No |
| FLT-17 | Payment collection through a licensed provider, with receipts | No |
| FLT-18 | Reminders, late-payment grace rules and a fair repossession process | No |

## 5. Data added

`company` (status, registration number) · `vehicle` (plate unique, status) · `plan` (type, amounts in kobo) · `application` (frozen terms) · `contract` (paid, commission, status) · `payment` (unique reference per contract) · `ticket` · `note` · `incident` · `disagreement` (payment or deposit, both sides, decision) · `audit`.

## 6. Verification

| Who | Production check | Prototype |
|---|---|---|
| Rider | Phone one-time code | None |
| Driver | NIN, licence, liveness selfie, state driver badge | Licence number and last 4 NIN digits, manual approval |
| Company | CAC lookup, director identity, address, insurance | CAC number typed in, manual approval |
| Vehicle | Registration papers, insurance, roadworthiness, ownership | Plate only |

A manual "approve" button is not verification. Do not describe users as verified to the public until the production checks exist.

## 7. CRM and support

Built: company driver list with status, trips, statement and private notes; support requests from riders and drivers with replies; SOS queue with acknowledge and resolve.

Later: lead pipeline for applicants, message templates, service-level timers, broadcast notices, ratings and complaints history, document expiry board.

## 8. Maps, live tracking and motion

Built (`apps/web/map.js`, `streets.js`): a map of Abuja's real streets, water, parks and landmarks from OpenStreetMap, with a moving camera, pan and pinch, zoom and recentre, filters (vehicle type, company, electric, air conditioning, boot, seats, child seat), tap a vehicle for distance and time, and Google Maps directions for drivers. Prices, distances and times follow the roads (`apps/server/src/roads.js`). Drivers get turn-by-turn directions with voice, and a new route when they leave the old one. See [the map data and its licence](../apps/server/map/README.md).

| Stage | Camera | What the rider sees |
|---|---|---|
| Browsing | Around pickup | Free vehicles moving, count and nearest distance |
| Searching | Pickup and asked driver | Radar pulse, search radius, distance line, answer timer, activity log |
| Accepted | Driver and pickup | Vehicle gliding closer, distance and minutes, plate and PIN |
| Arrived | Close on pickup | PIN |
| On the way | Vehicle and destination | Distance and time left |

Motion is switched off for people who ask their device to reduce it.

Privacy: before acceptance a rider sees only type, company, features and a rounded position. The assigned driver's exact position is shared only during the job. Each vehicle has a stable map ID while the server runs, so a free vehicle could be followed over time; rotate these IDs before launch.

The driver's place comes from their phone while they are online (about every 2 to 15 seconds as they move). Without permission they pick an area by hand. A browser stops sending when the app is closed, so background location needs the native app.

Still needed: live traffic, more cities, offline maps, and a push connection instead of asking the server every second.

## 9. AI assistant

- Server-side only; the key never reaches the phone. Model: Claude (`claude-opus-5-5`), low effort.
- Sends the question, role, verification status and, for drivers, plan type and balances. No names, plates or locations.
- Falls back to built-in help without a key. Limit: 20 questions per 10 minutes per user.
- Before launch: tell users their questions go to an AI provider, cover it in the data protection assessment, test answers in English and Pidgin, and review samples for wrong advice.

## 10. Risks that need a lawyer before launch

- Drive-to-own is likely hire purchase or credit: consumer protection, repossession rules and possibly lending licences apply.
- Company control over drivers may make them employees in law.
- High commissions or unclear terms can trap drivers. Proposal: show a worked weekly example before acceptance, a cooling-off period, and platform review of plan terms.
- Recording another party's payments invites disputes: add driver confirmation (FLT-13) before relying on statements.

## 11. What we can and cannot promise

More verified cars and one shared pool should **reduce** waiting. They cannot guarantee a car: night hours, outskirts and strikes will still leave gaps. Do not advertise "never stranded".

## 12. Next features to consider

Scheduled and airport pre-booking, "tell me when a car is free", USSD booking, shared rides, charging-station finder for electric vehicles, driver savings toward ownership, insurance bundles, fuel and maintenance records for fleets.

## 13. Driver bonus campaigns

A verified company runs campaigns for its own contracted drivers. Templates: trip quest, fuel support, EV charging bonus, weekend, peak hour, custom.

| Setting | Choices |
|---|---|
| Reward | Once when a trip target is reached, or on every qualifying trip |
| Budget | Total cap; no reward is added beyond it |
| Time | Start and end date, days of week, hours (may run past midnight), repeat once, daily or weekly |
| Filters | Electric or fuel vehicle, rides or deliveries, minimum distance |
| Anti-abuse | Limit on trips counted from the same rider |

Rules: terms cannot be edited after publishing; stopping keeps earned rewards owed; the company pays and records a reference. Fuel and charging support are trip-based; no fuel receipts or charger data are checked.

Later: platform-funded campaigns, rider promotions, streaks, tiers, driver confirmation of payment. Review targets for fatigue and add a daily driving-hours limit before launch.

## 14. Price and vehicle requirements

- The rider may offer 85% to 130% of the shown price, and raise it (same ceiling) while no driver has accepted.
- Requirements: air conditioning, large boot, 6+ seats, child seat, electric. Only matching drivers get the request. Features are self-declared and need inspection.
- Not built: several drivers counter-offering for the rider to choose, as inDrive does.

## 15. Package delivery

| Step | Rule |
|---|---|
| Book | Description and a photo (5 MB) or video (20 MB) of the package, then recipient name and phone, who pays, confirmation of no prohibited items. Weight is not asked for now. Only the sender and the courier can open the file; unused uploads are removed, used ones after 30 days |
| Vehicles | Motorbike up to 25 kg, keke 100 kg, car 150 kg, van 800 kg |
| Privacy | Driver sees recipient details only after accepting and until delivery |
| Pickup | Sender's 4-digit PIN |
| Drop-off | Recipient's 4-digit code; 5 wrong tries locks it for support |

Not built: recipient SMS or tracking link, photo proof, multiple stops, returns, cash on delivery for goods, insurance, delivery orders from partner apps.

Check with a lawyer before launch: courier licensing, liability for lost goods, and local motorbike restrictions.

## 16. Documents and verification (implemented)

| Who | Required before approval | Optional |
|---|---|---|
| Driver | Licence (with expiry), NIN slip, photo of face; with own vehicle: vehicle papers, insurance (with expiry) | Roadworthiness |
| Company | CAC certificate, director's ID | Proof of address, fleet insurance |

- JPEG, PNG or PDF, 5 MB, type checked from the file's contents. Only the owner and operations can open a file; a company cannot see its drivers' identity documents.
- An expired approved document stops the driver going online and receiving offers. A warning shows 30 days before.
- A change of name, plate or vehicle class sends the driver back for review.
- Drivers registered through a partner's signed API are vouched for by the partner; choosing a partner at sign-up does not skip the check.
- A person looks at each file. Nothing is checked against NIMC, FRSC or CAC, and there is no face matching or virus scan.

## 17. Company staff roles

| Role | Can change |
|---|---|
| Owner | Everything, including staff and company details |
| Manager | Vehicles, plans, campaigns, applications, notes, documents, support replies |
| Finance | Record contract payments and bonus payments |
| Viewer | Nothing |

Everyone can view. Removing someone ends their access at once, and changes are logged with their phone number. The owner cannot be removed or transferred yet.

## 18. Shared rides (implemented)

**Problem:** "one chance" robbery, mistrust of strangers, high solo fares, and scrambling for cars at junctions.

| Concern | What the app does |
|---|---|
| Unknown people in the car | Every passenger signs in with a phone number; names, ratings and ID-check status are shown; a rider can accept ID-checked passengers only |
| Someone added off the app | The rider is told only listed passengers belong, and has a one-tap alert |
| Fake driver or car | Reviewed driver, plate shown before boarding, a PIN per passenger |
| Nobody knows where you are | A follow link shows car, plate, driver's first name and position until the trip ends |
| Rushing and theft at bus stops | The seat is held and the pickup point named; free seats are shown before booking, while the driver answers and during the ride |
| Fare | 55% of the solo fare per seat, two seats never above 90%; fixed even if nobody else joins |
| Isolation | Car chat with quick phrases |
| A passenger you do not want again | "Don't match me again", and a co-passenger trip report |

**Matching:** a car already on the route comes first, else the nearest free driver who opted in. People share a car only when they are on one route. They may get in and out at different junctions, but: their trips head the same way (within 45°); every stop made while someone is in the car lies on that person's own line (within 2 km, less on short trips) and not behind the car; and they really travel together for part of it. The car may be at most 8 km of driving from the new pickup, a near pickup is preferred, and the passenger sees the distance and minutes before booking. However many people join, nobody rides more than a fifth further than their own trip (between 1.5 and 5 km), and someone still waiting waits at most 2 km of driving longer.

**Privacy:** passengers never see each other's surname, phone, pickup or destination. Chat is visible from the moment you join.

**Not solved:** the app cannot see who is physically in the car; ID checks are manual; no gender preference (it cannot be verified honestly yet); routes follow the roads but do not know about traffic, so two sides of an expressway or a river look close: a road map service must supply the route before launch; bonus campaigns count a shared journey once; the 55% price is a placeholder; shared-taxi rules in each state need legal advice before launch.

**Documents are enforced** for going online and for company actions, including accounts approved before the rule. Demo bots and drivers registered through a partner's signed API are exempt.

## 19. Operations desk (implemented, at /admin)

| Screen | What it does |
|---|---|
| Dashboard | What is happening now, today beside yesterday at the same time, everything waiting for this person, trips by type, bookings by the hour, latest decisions and setup progress |
| Live | Every online vehicle on the map, filtered by state, area, trip type (ride, shared seat, delivery), status and vehicle, trips under way with problems first, call driver or rider, cancel a trip that has not started (no fee) |
| Pricing | Fare table per vehicle class, platform fees (never above 10%), shared seat share, late cancellation fee |
| Partners | Each partner's drivers, trips and earnings; change shares; suspend or resume |
| Audit log | Sign-ins (also failed ones), reviews, decisions, price and partner changes, company staff actions; searchable |

- A trip is flagged when no driver is found after 1 minute, pickup takes over 20 minutes, the wait at pickup passes 10 minutes, the trip runs far past its estimate, or the driver's app goes silent.
- Price, fee and share changes apply to bookings made afterwards. A booked trip keeps the fees agreed at booking.
- Price and partner changes and trip cancellations need a written reason.
- Surge pricing controls are not included: there is no surge in the product yet.

## 20. Junction-managed fleets (implemented)

A company asks for one of two services from its account. Operations answers with its terms, and nothing starts until the owner accepts them. Either side can stop before that: operations can decline, the owner can cancel or turn the terms down. Terms cannot be sent without a fee, though the fee can be zero.

| Service | What we do | What the company keeps doing | Money |
|---|---|---|---|
| Full management | Take over cars, recruit and manage drivers, arrange insurance and maintenance, run daily operation | Watches: cars, drivers, statement | Fee as % of money collected from drivers. Costs borne by Junction or by the owner, per agreement |
| Recruitment only | Screen applicants and recommend | Decides, assigns cars, manages drivers | Fixed fee per driver placed |

Under full management the owner cannot change plans, applications, managed cars or their driver contracts. Every step by our team, insurers and workshops is in the audit log.

### Who does what

| Party | Screen | Responsibilities |
|---|---|---|
| Car owner | /company, Junction service | Ask for the service, accept or turn down the terms, hand over cars and papers, read the statement and each cost, ask to end the agreement |
| Fleet team | /admin, Managed fleet | Send terms, hand over, assign partners, recruit, record driver payments, request cover, file claims, send cars to the workshop, approve prices, confirm work, pay bills and owners |
| Insurer | /service | Price and issue cover, look at claims, ask questions, make an offer or turn it down, record the payment |
| Workshop | /service | Price each line or decline, start, ask for extra work, finish with odometer reading, photos and guarantee |
| Driver | /driver, "My car" | Report accidents and faults, send odometer readings, take the car in, see cover, visits and service dates |

### Workflows

```mermaid
flowchart LR
  subgraph Cover
    R1[We ask for cover] --> P1[Insurer gives a price] --> A1[We accept] --> M1[We pay the premium] --> I1[Policy issued. Cover starts]
  end
  subgraph Claim
    D2[Driver reports the accident] --> F2[We file the claim] --> S2[Insurer looks at it] <--> Q2[Insurer asks, we answer]
    S2 --> O2[Offer] --> C2[We accept] --> T2[Insurer pays]
    T2 --> W2[Beyond repair: car written off]
  end
  subgraph Workshop
    B3[Service nearly due, or a repair] --> Q3[Workshop prices each line] --> V3[We approve] --> G3[Car in the workshop] --> E3[Extra work: asked for first] --> N3[Finished] --> K3[We check it. Car goes back]
  end
  I1 --> D2
  C2 --> B3
```

**Insurance**
- No premium, no cover: a policy can be issued only after the premium is recorded as paid (NIIRA 2025, s.60).
- A renewal is asked for 30 days early on the same terms. A person still accepts the price.
- An accident report asks first whether everyone is safe, then for place, time, other side, police report and photos. The claim is made from it, so nothing is typed twice.
- The insurer has 60 days to settle an admitted claim (NIIRA 2025, s.210). The desk sees the date, and is told when it has passed.
- A claim that was turned down can be sent back once. After that the way on is a complaint to NAICOM.
- Third party cover never pays for our own car.
- The excess is paid by the owner or Junction, as agreed. A person can put it on the driver, with a reason. The driver is never charged twice for one accident.
- Beyond repair: once the insurer has paid, a person enters what goes to the driver and why. The contract ends, the car is closed and its cover stops.

**Maintenance**

| Work | Every |
|---|---|
| Engine oil and filter (not for electric cars) | 5,000 km or 180 days |
| Brakes; tyres and alignment; full safety check | 10,000 km or 180 days |
| Air and cabin filters; battery and electrics; coolant and other fluids | 20,000 km or 365 days |

- These are starting values and can be changed for each car.
- A service is booked by itself when something is nearly due. The price is still approved by a person, unless it is within the service price limit, which starts at ₦0.
- Extra work needs a yes before it starts. Finished work is checked before the car goes back on the road.
- A repair under guarantee goes back to the same workshop at no charge.

**The driver's rent** stops for as long as a managed car cannot be used: no cover, unsafe, or in the workshop.

**What the driver is told.** Each line is a message in the app and, if the driver has turned notifications on, an alert on the phone. A tap opens My car or My car plan.

| When | Message |
|---|---|
| Cover starts, or there is none in force | Policy number and end date, or do not drive |
| Report answered, claim sent, inspection day, offer accepted, claim turned down | What happens next |
| Work approved | Which workshop, its address and the day |
| The day before | Reminder |
| Half a day after a missed visit | Agree another day. The desk sees it too |
| Work started, work checked | We have it; ready to collect, with the guarantee |
| Odometer reading is old | Send today's reading |
| A charge | Amount, reason and how to ask us to look |
| Written off | The driver's share and the reason |

Other rules:
- A driver cannot go online in a managed car without cover in force, while it is unsafe, or while it is in the workshop.
- Drivers of managed cars are not asked to upload that car's papers or insurance.
- Insurers and workshops see only their assigned cars, jobs and bills, and the driver's first name and phone while a job is open.

### What we owe
| To | When the amount is created | Due |
|---|---|---|
| Insurer | Premium, when we accept the price | 14 days, and before cover starts |
| Workshop | Quoted price, when we confirm the work. With an approved claim, only the part the insurer does not cover (we assume the insurer pays the workshop directly) | 14 days |
| Car owner | Collections, less our fee, less their costs, less what we paid, plus what they paid us | Recorded by operations; below zero means the owner owes us |

Operations also records what an owner pays us (placement fees, or costs above collections), with a reference. It cannot exceed what is owed. An ended agreement stays on the Fleet tab until its balance is zero.

These are records. No money is moved.

### Not built
The owner's approval of large repairs, text messages (SMS), notifications on iPhones, scheduled statements and invoices as files, VAT and withholding tax, pro-rata premium refunds, telematics for odometer and location, more than one user per insurer or workshop.

### Needs a lawyer and a broker before real use
- A written management agreement for each owner: liability for accidents, damage, theft and fines, and how to end it.
- Insurance must come from an insurer licensed by NAICOM, cover ride-hailing and delivery use, and name the owner. Junction is not the insurer.
- Drive-to-own and rental terms: hire-purchase and consumer protection rules.
- Whether drivers we recruit and manage count as our workers.
- Holding owners' money: how it is kept, reported and taxed.

## Private car owners (implemented)

A person who owns a car can join without a CAC number. Verification needs their ID, a photo of their face and proof that they own the car. They can list up to 5 cars; beyond that they register as a business. Their own name is not shown to riders or drivers (they appear as "Private owner" with a short code), and their cars carry the Junction brand.

Limit: proof of ownership is checked once per owner, not once per car.

## Car owner and company screens (implemented)

**Registration** takes five steps: who you are, how you want to use Junction, your details, your cars, and a last check.

| Choice | What happens once verified |
|---|---|
| I will manage my cars and drivers | The owner publishes an offer (drive to own, rent, commission, salary or other) and approves drivers |
| Junction manages everything | A full management request is filed automatically; our team agrees the fees first |
| Just find me drivers | A recruitment request is filed automatically |

Cars can be listed while the owner waits for verification (up to 20, or 5 for a private owner). Drivers see nothing until the owner is verified. A refused owner can fix documents and send the registration again.

**Dashboard.** A side menu on a wide screen; on a phone, a bar with Home, Cars, Drivers, Money and More.

| Page | What it answers |
|---|---|
| Home | How much came in over 30 days and what is left, what needs the owner now, where the cars are, and the next set-up step. Each item opens the action itself, and the bell shows the same list |
| Cars | Each car's status, driver, 30-day income and warnings. Papers and service dates, faults to answer, off the road, photos, earlier drivers |
| Drivers | Who has a car, who is behind, who says they paid. Call, message, record or refuse a payment, notes, handover and return condition, end the contract. Also applications, offers and bonuses |
| Trips | Every trip made in the owner's cars, by area only, with search and a CSV |
| Earnings | Four periods. Overview, by car, by driver, and a statement with CSV: received, due, fees, costs, salaries, bonuses, what is left |
| Junction service | Request, terms to accept, statement, each cost, repairs and claims, ask to end |
| Help and safety | SOS alerts, questions and messages from drivers, trip reports |

The code is split by subject: `company.js` (frame, Home, Trips, service, support, settings), `company-core.js` (what they share), `company-cars.js`, `company-drivers.js`, `company-offers.js` and `company-money.js`.

## How each way of joining is handled (implemented)

The desk sees every driver under **Driver sign-ups**, with the stage they are at and whose move it is.

| Way of joining | Our team | The company |
|---|---|---|
| Own car | Checks the driver and the car's papers | – |
| Needs a car | Checks the driver, then offers a company's car | Approves and hands over the car |
| Company car (commission or salary) | Checks the driver | Approves, hands over the car, takes its share or pays the salary |
| Rent to drive | Checks the driver | Approves, takes the deposit, hands over the car, records the rent |
| Drive to own | Checks the driver | The same, until the full price is paid and the car becomes the driver's |

For fleets we manage, our team does the company's part under **Managed fleet**. If a company leaves an application unanswered, the desk can close it with a reason, so the driver is free to take another car.

**Terms.** The standard terms are at `/terms` and their text is in `apps/server/src/work-terms.js`. Change its version whenever the text changes: a driver must accept the version in force, and each agreement keeps the version and date accepted. The terms leave running costs, notice, and what money comes back to each company's offer, so the offer form asks for them. The text is a draft that a lawyer has to approve before launch.

**Limits.** Overdue rent does not stop a driver from going online. A driver can ask to stop, but only the company, or our team for a managed car, ends the contract.

## When a driver has paid for the car (implemented)

For every drive-to-own car, whoever runs it.

1. The last payment is recorded. The car is the driver's: no more rent, and they can keep driving. They can print a proof of payment.
2. The company has 14 days to hand over the original papers, the signed change of ownership, every key, and to take off the tracker. The papers and the change of ownership cannot be left out. Missing keys need a reason. The insurance can follow.
3. The driver signs with their full name, or says what is missing.
4. If it is late, the driver can ask our team. If we agree, the company gets 7 more days.
5. The driver registers and insures the car in their own name, and sends both papers. For a managed car the insurer is asked to change the name on the policy.

A managed car leaves our care once the papers are signed for. The proof of payment does not replace the signed change of ownership. The change at the licensing office happens outside Junction.

## Connecting a company's own fleet software

For fleet management software a company already uses. The owner creates the keys under **Settings → System connection**.

| Call (send `Authorization: Bearer <API key>`) | What it does |
|---|---|
| `GET /v1/fleet-api/me` | The company and its verification status |
| `GET /v1/fleet-api/vehicles`, `drivers`, `contracts`, `applications`, `trips` | The company's own records. No rider details, no driver phone numbers |
| `POST /v1/fleet-api/vehicles` | Add a car (`plate`, `model`, `vehicleClass`, …) |
| `POST /v1/fleet-api/vehicles/{id}` | Edit a car (`model`, `make`, `color`, `fuel`, `rangeKm`, `features`) |
| `POST /v1/fleet-api/vehicles/{id}/media?view=front` | Upload a photo or video as the raw request body. `view` is `front`, `back`, `left` or `right`; leave it out for a video. Photos up to 5 MB, video 20 MB |
| `POST /v1/fleet-api/vehicles/{id}/media/remove` | Remove one (`mediaId`) |
| `POST /v1/fleet-api/applications/{id}` | Approve (`approve: true`, `vehicleId`) or decline (`approve: false`) a driver. The driver must already be verified, and approving records the deposit as received |
| `POST /v1/fleet-api/payments` | Record a driver payment (`contractId`, `amountKobo`, `ref`). The same `ref` twice is recorded once |
| `GET /v1/fleet-api/events?after=<seq>` | Messages, for systems that cannot receive webhooks |

**Try it.** `apps/fleet-demo/app.js` is a small stand-in for a company's own software (one file, no packages). Start Junction with `--demo`, create a key, set `FLEET_API_KEY` and `FLEET_SIGNING_SECRET`, run it, and save `http://127.0.0.1:4201/junction` as the webhook address. Its three numbered parts are all a real system needs: one function to call Junction, one to check a signature, and its own screen.

**Webhooks.** Events: `application.received`, `contract.started`, `contract.ended`, `payment.recorded`, `vehicle.added`, `vehicle.removed`, `trip.completed`, `ping`. Each is a POST of `{ seq, type, at, data }` with `x-timestamp` and `x-signature`, the HMAC-SHA256 (hex) of `timestamp.POST.path.body` using the signing secret. Failed messages are retried up to 6 times with growing gaps; the company can send them again.

**Protections.** Keys are shown once and only a hash is kept. 120 calls a minute. Webhook addresses must be public HTTPS (local addresses only in the local demo). The desk can switch a connection off, and a suspended company is locked out. Before production, also block private network ranges at the network level, because a name can change its address between our check and the send.

## Operations desk: records, team and roles

- Every screen shows records as rows or tiles (**List** / **Grid**); each opens a pop-up with its details and actions.
- **Users** covers passengers, drivers and companies. A record shows trips, contracts, documents, wallet, support and actions, each only if the viewer's role covers it. Opening one is written to the audit log.
- **Team** holds people and roles. Besides the five built-in roles you can add your own from the list of permissions. Nobody can grant, or manage someone holding, a permission they do not have themselves.
- **Trips** keeps every booking with its map, fare, driver and timeline, filtered by state, area, date, status and type. Users filter by state, area and join date; the audit log by date. The state is worked out from the nearest state capital, or read from a company's address.
- **Dashboard** lists only work the viewer's role covers, including managed fleet work, money to approve and messages, which open on their own pages. Queues are oldest first, show five rows until opened in full, and can be looked at one at a time. A trip type opens the live map already filtered.
- **Live map, trip type:** shows the matching trips, the drivers on them, and the free drivers who take that kind of trip. The vehicle filter also finds trips that have no driver yet.
- **Search** (the box at the top, or Ctrl+K) finds pages, people, trips, partner apps, team members and settings. It shows only what the viewer's role may open.
- **Records link to each other:** a trip opens its driver and passenger, a person opens their trips and wallet, and a wallet opens the person.
- **Reports** compares 7 days, 30 days or 13 weeks with the same time before: trips, fares, our fees, how bookings ended, busiest areas, ways to pay, cancel reasons and who drove.
- **Settings** covers business details, payments, trips and matching, sign-ups and documents, safety, a notice to users, desk security, and setup and backups. Setup lists what is connected and what is still missing before real users. Nothing is saved until the person has seen each change as old → new.

| Setting | What it changes |
|---|---|
| Ways to pay, services, vehicle types | They leave the passenger app within a minute, and the server refuses them for new bookings |
| Take new bookings: off | New bookings are refused with our message; trips already booked carry on |
| Answer time, search time, distance | How drivers are found, from the next request |
| Sign-ups | New accounts are refused; existing people still sign in |
| Extra documents | The driver or company must have them approved before working |
| Emergency number | Every call button in the apps |

## How the user types depend on each other (reviewed 22 December 2026)

```mermaid
flowchart LR
  O[Car owner or company] -- offers, approvals, answers --> D[Driver]
  D -- applications, payment claims, faults, notice --> O
  D -- trips --> P[Passenger]
  P -- bookings, ratings, reports, SOS --> D
  O -- documents, service requests --> A[Operations desk]
  A -- verification, terms, statements --> O
  A -- verification, support, SOS --> D
  A -- cover and repair requests --> V[Insurer and workshop]
  V -- policies, prices, bills --> A
  T[Partner apps] -- orders --> D
```

| Process | Starts with | Answered by | The other side is told |
|---|---|---|---|
| Join | Owner or driver sends documents | Desk | Yes, with the reason if refused |
| Get a car | Driver applies, or the desk proposes a car | Owner (desk for managed cars), within 3 days | Yes. The driver's other applications close once one is approved |
| Hand over or return the car | Owner records odometer, condition and photos | Driver signs, or says what is wrong | Yes |
| Deposit | Owner settles it after the contract ends | Driver may ask the desk | Yes, with every figure and the reason |
| Payment not agreed | Driver asks from the payment itself | Desk decides after reading both sides | Yes, both get the reason |
| Pay | Driver says "I have paid", or the owner records it | Owner or finance staff | Yes. A claim counts for nothing until confirmed |
| Fault or accident | Driver reports it | Owner (desk for managed cars) | Yes, with the answer |
| Off the road | Owner, with a reason | – | The driver goes offline and sees why |
| Stop driving | Driver asks | Owner ends the contract | Yes |
| Junction service | Owner asks | Desk sends terms, owner accepts | Yes, at each step |
| SOS | Passenger or driver | Desk. The owner sees that it happened | Yes |

### Gaps found in this review and closed

| Gap | Now |
|---|---|
| Our team could start managing cars on terms the owner never saw | The owner accepts the exact terms sent; an empty fee is refused |
| Companies and the fleet API received the passenger's typed pickup and drop-off address | The nearest area only |
| A company could see trips, reports and SOS alerts from outside the time a driver held its car | Only the contract period |
| The 5% share was charged twice when a company recorded money it had already been charged for as a share of fares | Charged once. Amounts charged before the fix are not corrected |
| One check on whether a driver may go online replaced another | All checks apply |
| A driver could not say they had paid, ask to stop, withdraw an application or report a fault on an owner-run car | All four, with an answer from the owner |
| Owners had no papers, service dates or off-road switch for cars they run themselves | Added, with a reminder 30 days ahead |
| Owner and driver had no way to talk | Call and message from either page |
| No record of the car's condition when it changed hands | Odometer and condition at handover and return, seen by both |
| Managed costs were one total | Each premium and repair is listed |
| A car paid off by its driver stayed with the company | It leaves the fleet, and the papers are handed over and signed for |
| An application could wait for ever | The owner has 3 days from the day Junction has checked the driver. A reminder goes out in the last day, then the application closes and the driver may apply elsewhere |
| Handover had no photos and no signature | Up to 8 photos from each side. The driver signs with their full name or says what is wrong. The owner can correct it until it is signed |
| Returning a deposit was not recorded | Settled once: sent back (with the transfer reference), used for unpaid money, or kept with a reason |
| A payment disagreement could not reach the desk | Drivers ask from the payment or deposit, at once if refused or after 3 days without an answer |

### Still open

- A decision by the desk changes the records only. Nobody is made to send money, and there is no appeal inside the app.
- The handover record is optional. A typed name is a simple signature, not a certified one.
- An owner cannot see cars on a live map, only the area of a driver who is online.
- Rent is recorded, not collected. Taking it from the driver's wallet needs the driver's consent and a licensed payment provider.
- Statements are not sent on a schedule.

## Deadlines, handover, deposits and disagreements (implemented)

- **Answering a driver.** The 3 days start only when Junction has checked the driver, because the owner cannot approve before that.
- **Handover record.** Changing a record clears the driver's earlier answer and asks them again. A signed record is locked. If the record changed while the driver was reading it, the signature is refused and they are shown the new one.
- **Deposit.** Drive to own has nothing to return, because the deposit counts towards the car. Money used for unpaid rent is recorded as a payment.
- **Disagreement.** An upheld payment counts as paid and is marked as decided by Junction. An upheld deposit asks the owner to send an amount and record it. If the desk asks for more than was kept, it means the first transfer never arrived, and that transfer is removed from the record. If the owner records the payment while the desk is still looking, the disagreement closes by itself.
- **Cars we manage.** Our own team records, settles and answers. Someone other than the person who answered the driver should decide; the screen says so but the server does not enforce it.

| Route | Who | Use |
|---|---|---|
| `POST /v1/company/contracts/{id}/handover` | Owner, manager | Record or correct (`when`: `given` or `returned`) |
| `POST /v1/company/contracts/{id}/deposit` | Owner, finance | Settle the deposit |
| `POST /v1/company/disagreements/{id}` | Owner, manager, finance | Give the owner's side |
| `POST /v1/drivers/me/contracts/{id}/handover` | Driver | Sign, or say what is wrong |
| `POST /v1/drivers/me/contracts/{id}/disagree` | Driver | Ask the desk about a payment or deposit |
| `POST …/contracts/{id}/photos?for=…` | Either side | Add a photo to a record or disagreement |
| `POST /v1/admin/disagreements/{id}` | Safety and support | Decide, with a reason |
