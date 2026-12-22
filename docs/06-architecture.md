# Architecture plan

## 1. Approach

Start as a **modular monolith** with clear module borders, not dozens of microservices. Split out location and dispatch first, when load shows it.

```mermaid
flowchart LR
  subgraph Clients
    R[Rider app]
    D[Driver app]
    F[Fleet and partner portals]
    A[Admin]
  end
  subgraph Edge
    G[API gateway, WAF, rate limits]
    WS[Realtime gateway]
  end
  subgraph Core
    ID[Identity and verification]
    QP[Quotes and pricing]
    OR[Orders]
    DI[Dispatch]
    LO[Location]
    PA[Partner adapters]
    LE[Ledger and settlement]
    SA[Safety and support]
    NT[Notifications]
  end
  subgraph Data
    PG[(PostgreSQL + PostGIS)]
    RD[(Redis: geo, locks, presence)]
    Q[[Event stream]]
    OB[(Object storage)]
  end
  R & D --> G
  R & D --> WS
  F & A --> G
  G --> ID & QP & OR & LE & SA
  OR --> DI --> LO
  PA <--> OR
  LO --> RD
  DI --> RD
  OR & LE --> PG
  OR --> Q --> NT & LE & SA
  ID --> OB
  PA <--> EXT[Partner platforms]
  LE <--> PSP[Payment provider]
```

## 2. Technology choices

| Area | Production choice | Why | Prototype |
|---|---|---|---|
| Mobile | React Native (Expo) or Flutter, one codebase for Android and iOS | Background location and push need native apps | Mobile web |
| Backend | TypeScript (NestJS or Fastify); Go for location if needed | Hiring, shared types | Node, no dependencies |
| Database | PostgreSQL with PostGIS | Transactions for money and orders | Works from memory, saved to SQLite |
| Fast state | Redis GEO, locks with expiry | Nearby search, offer locks | In memory |
| Events | Kafka or managed equivalent, outbox pattern | Reliable side effects | Direct calls |
| Maps | Mapbox or Google; evaluate OSRM for cost | Cost per trip matters | OpenStreetMap roads of Abuja, routed on our own server (`roads.js`), no fee per trip |
| Cloud | AWS (af-south-1, Cape Town) or a region with lower measured latency; CDN edge in Lagos | Test latency and data-transfer rules first | Local |

## 3. Module rules

- Each module owns its tables. Others call its interface or read its events.
- Only **Orders** changes order state. Only **Ledger** writes money rows (append only).
- Partner differences live in **adapters**; the core sees one order model.
- Events: `order.created`, `offer.sent`, `order.accepted`, `ride.started`, `ride.completed`, `payment.settled`, `sos.raised`.

**Settings (`settings.js`):** one list describes every setting: its label, limits, standard value and the permission needed. It is checked, saved and logged in one place, and handed to the parts that use it (`platform.rules`, the wallet limits, the document list, desk sessions). A trip keeps the prices and free-cancelling time it was booked with. The apps read the public part from `/v1/config` once a minute and keep the last answer for when there is no connection.

## 4. Key decisions

| Decision | Reason | Cost |
|---|---|---|
| Opt-in handshake, no scraping | Legal and account safety | Slower supply growth |
| Shaped on Beckn verbs, plain REST first | Easier for small operators | An adapter is needed to join Beckn networks |
| Never hold customer funds | Avoids money-transmission licensing | Depends on provider split features |
| City as configuration | Rules differ by state and country | More settings to manage |
| Sequential offers first | Simple and fair; batch matching later | Slightly slower at peak |
