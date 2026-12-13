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

## 5. Cancellation, safety, payment, dispute

| Flow | Rule |
|---|---|
| Rider cancels before acceptance | Free |
| Rider cancels more than 2 min after acceptance | Small published fee, paid to driver |
| Driver cancels | Order returns to search; counts toward reliability |
| Rider no-show | Driver waits 5 min from arrival, then may cancel with fee |
| SOS | Incident, emergency number 112 shown, safety agent calls, trip evidence frozen |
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
| Rider | Phone and code, address search and movable pin (built-in list of Abuja places), home with live map, options, offer a price, searching, no driver, assigned, PIN, on trip, receipt, rating, trip history, trip detail and report, SOS, support, account, profile and saved places, delete account |
| Driver | Phone and code, sign-up, document upload, review status, offline/online, offer, pickup, PIN, trip, completion, rating, trip history, earnings, work plans, bonuses, SOS, support, account, name and vehicle editing, delete account |
| Company | Phone and code, registration, document upload, overview, vehicles (edit, remove), plans (close), campaigns, applications, drivers and payments, safety, support and trip reports, company details, team and roles, activity log |
| Shared ride | Rider: share tab, seat prices, co-passengers, car chat, not-on-the-list alert, trip link, follow-a-trip page. Driver: opt-in, add-passenger request, numbered stops, per-passenger PIN and drop-off |
| Admin | Document review, verification queue, SOS, trip reports, support, live trips and map, pricing, partners (add, keys, testing or live), audit log |
| Partner | Sign-in, setup steps, keys, drivers, statement and CSV, messages |
| Managed fleet | Owner: request and statement. Operations: Fleet tab. Insurer and workshop desk. Driver: My car |

Not built: splash and language, permissions, wallet, help articles, phone number change, notifications, payouts, driver "connected sources" and settings, company live map, charging view, earnings and statements.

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
