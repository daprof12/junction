# Software Requirements Specification (SRS)

Structure follows ISO/IEC/IEEE 29148 in shortened form. "Shall" marks a requirement.

## 1. Scope

Rider app, driver app, operator/fleet portal, admin console, ride platform APIs, partner handshake API.

**Prototype status:** the code in this repository implements a subset. The "Proto" column says which.

## 2. Functional requirements

| ID | Requirement | Acceptance check | Proto |
|---|---|---|---|
| AUTH-1 | The system shall verify a phone number by one-time code | Wrong or expired code is refused | No |
| AUTH-2 | Each call shall be tied to a role: rider, driver, partner, admin | A driver token cannot call rider endpoints | Partial |
| QUO-1 | The system shall return quotes per vehicle class with distance, time and price | Quote expires after 5 minutes | Yes |
| QUO-2 | A rider offer shall be accepted only within 85% to 130% of the estimate | 84% is refused | Yes |
| QUO-3 | The agreed fare shall not change after driver acceptance unless the rider changes the trip and confirms | No API raises an accepted fare | Yes |
| ORD-1 | The order shall follow the state machine in section 3 | Illegal transition is refused | Yes |
| ORD-2 | Order creation shall be idempotent per client key | Same key returns the same order | Yes |
| DIS-1 | Only online, verified, free drivers of the requested class shall be offered | Offline driver gets no offer | Yes |
| DIS-2 | One order shall have at most one accepted driver | Second accept is refused | Yes |
| DIS-3 | One driver shall hold at most one live offer or ride | No double booking | Yes |
| DIS-4 | An offer shall expire after 15 seconds and move to the next driver | Timeout re-offers | Yes |
| DIS-5 | An EV shall be offered only if range covers pickup, trip and a 20% reserve | Low-range EV skipped | Yes |
| RIDE-1 | The ride shall start only with the rider's 4-digit PIN | Wrong PIN is refused; 5 tries lock it | Yes |
| RIDE-2 | The rider and driver shall see live status within 3 seconds | Measured in test | Polling |
| SAFE-1 | SOS shall raise an incident with location and trip | Incident appears in admin | Yes |
| SAFE-2 | A rider shall be able to share a read-only trip link | Link expires after the trip | No |
| SAFE-3 | The system shall flag long stops and route deviation | Alert within 60 seconds | No |
| PAY-1 | Card and transfer payments shall go through a licensed payment provider | No card data stored by us | No |
| PAY-2 | Every completed ride shall produce a balanced ledger entry | fare = driver net + partner + platform + levy | Yes |
| PAY-3 | Platform plus partner deductions shall not exceed 10% (levies excluded) | Enforced in code | Yes |
| PAY-4 | Money shall be stored as integer kobo | No floating-point balances | Yes |
| PAR-1 | Partner requests shall be signed (HMAC-SHA256) with a timestamp | Bad or stale signature is refused | Yes |
| PAR-2 | A partner shall see only its own orders and drivers | Cross-partner read is refused | Yes |
| PAR-3 | A partner shall be able to push an order, and register supply | Sandbox test passes | Yes |
| PAR-4 | Webhooks shall be signed, retried with backoff, and de-duplicated | Replay has no effect | No |
| DRV-1 | A driver shall upload licence, vehicle papers, insurance, identity | Unverified driver cannot go online | Flag only |
| ADM-1 | Every admin action shall be logged and immutable | Audit query returns actor and time | No |

Company, contract, verification, safety desk and assistant requirements (FLT-1 onward) are in [11-fleet-platform.md](11-fleet-platform.md).

## 3. Order state machine

```mermaid
stateDiagram-v2
  [*] --> SEARCHING
  SEARCHING --> ACCEPTED: driver accepts
  SEARCHING --> NO_DRIVER: list exhausted
  SEARCHING --> CANCELLED
  ACCEPTED --> ARRIVED
  ACCEPTED --> SEARCHING: driver cancels
  ACCEPTED --> CANCELLED: rider cancels
  ARRIVED --> IN_PROGRESS: PIN ok
  ARRIVED --> CANCELLED
  IN_PROGRESS --> COMPLETED
  NO_DRIVER --> [*]
  COMPLETED --> [*]
  CANCELLED --> [*]
```

## 4. Non-functional requirements

| ID | Requirement |
|---|---|
| NFR-1 | Availability: 99.9% monthly for ride and dispatch APIs |
| NFR-2 | Latency: p95 under 300 ms for quotes and accept, excluding mobile network |
| NFR-3 | Scale target, year 1: 5,000 online drivers, 50 orders per second peak |
| NFR-4 | Location: driver ping every 4 s on trip, 10 s idle; batched when offline |
| NFR-5 | Data use: under 5 MB per rider trip; app usable on 3G and Android 8+ with 2 GB RAM |
| NFR-6 | Accessibility: WCAG 2.2 AA; touch targets 48 px |
| NFR-7 | Recovery: RPO 5 minutes, RTO 30 minutes |
| NFR-8 | Privacy: NDPA 2023 and GAID 2025; purpose limits and retention periods |
| NFR-9 | Localisation: Naira, Africa/Lagos time, right string length for 5 languages |

## 5. External interfaces

Maps and routing (Google Maps Platform, Mapbox, or OSM with OSRM), SMS and voice OTP, payment provider with split settlement, identity verification (NIN and licence through a licensed verification vendor), push (FCM, APNs), partner APIs.

## 6. Constraints and assumptions

- No use of another company's private APIs or app automation.
- Operator licences and levies are configuration per city, confirmed by counsel.
- Network is unreliable: every write is idempotent.
