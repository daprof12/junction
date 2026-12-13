# Product Requirements Document (PRD)

Working name: **Junction** (placeholder; run a trademark and domain check before public use).

## 1. Problem

- Drivers and riders install several apps and keep switching to find an order or a car.
- New operators, especially EV fleets, have supply but too few orders.
- Drivers distrust platform deductions; riders distrust fare changes.

## 2. Vision

One rider app and one driver app for every operator that connects. One request reaches all connected supply; one driver inbox receives all connected demand.

## 3. Users

| Persona (hypothesis, to validate) | Need | Frustration |
|---|---|---|
| Ada, 29, Lagos commuter | Quick car at a known price | Cancellations, fare changes |
| Musa, 41, Abuja driver, leased car | Steady orders to meet weekly payment | Idle time, high commission |
| Kemi, EV fleet manager | Keep 200 cars busy, track range | No demand |
| Tunde, operator integrations lead | Connect once, settle cleanly | Custom integrations |
| Ngozi, support and safety agent | Resolve disputes fast | No trip evidence |

## 4. Goals and measures (first 12 months, one city)

| Goal | Measure | Target (to be validated) |
|---|---|---|
| Riders get a car | Request fill rate | 85% |
| Fast pickup | Median ETA | 8 minutes |
| Drivers stay busy | Trips per online hour | 1.2 |
| Fair money | Total deduction on a fare | 10% or less |
| Trust | Completed trips with a fare changed after acceptance | 0 |
| Partner value | Live partners | 3 |
| Reliability | Ride API availability | 99.9% |

## 5. Scope

Priority: **P0** launch, **P1** next, **P2** later.

| ID | Feature | Pri |
|---|---|---|
| F01 | Phone sign-up with one-time code | P0 |
| F02 | Pickup and destination, landmarks, saved places | P0 |
| F03 | One quote list across connected operators | P0 |
| F04 | Upfront price, or a bounded rider offer | P0 |
| F05 | Sequential dispatch, one-winner acceptance | P0 |
| F06 | Live tracking and status | P0 |
| F07 | Ride start PIN, trip share, SOS | P0 |
| F08 | Cash, bank transfer, card through a licensed provider | P0 |
| F09 | Itemised receipt and rating | P0 |
| F10 | Driver documents and vehicle verification | P0 |
| F11 | Driver online/offline, earnings, payout | P0 |
| F12 | Partner handshake API and sandbox | P0 |
| F13 | Settlement ledger and partner statements | P0 |
| F14 | Admin: verification, disputes, incidents | P0 |
| F15 | EV range-aware matching, charging stops | P1 |
| F16 | Fleet portal (vehicles, drivers, lease view) | P1 |
| F17 | Delivery and parcel orders | P1 |
| F18 | Pidgin, Hausa, Yoruba, Igbo | P1 |
| F19 | USSD / SMS booking for feature phones | P2 |
| F20 | Scheduled rides, corporate accounts | P2 |
| F21 | Company and car dealer platform, work plans, driver contracts ([details](11-fleet-platform.md)) | P0 |
| F22 | Live map of all available cars | P0 |
| F23 | Support desk and company CRM | P1 |
| F24 | AI help assistant | P1 |
| F25 | Company bonus campaigns ([details](11-fleet-platform.md#13-driver-bonus-campaigns)) | P1 |
| F26 | Vehicle requirements and raise price | P1 |
| F27 | Package delivery | P1 |
| F28 | Shared rides: seat booking, matching, per-passenger PIN, chat, trip link | P1 |

**Not in scope:** automating, scraping or screen-reading other companies' apps; holding customer money ourselves; our own vehicles.

## 6. Order types

Car (economy, comfort, XL), EV, keke (tricycle), okada only where the law allows it (it is restricted in parts of Lagos and Abuja), delivery.

## 7. Money model

- Our own orders: platform fee **8%** (configurable).
- Partner orders: the partner's share plus our network fee **3%**.
- **Hard cap: platform plus partner deductions never exceed 10%** of the fare. The server enforces this. Statutory levies are outside the cap.
- No hidden booking fee. Statutory levies are shown as their own line.
- Later: flat daily driver subscription as an option (drivers have asked for this).

At 3 to 8%, margin is thin. Finance must model cost per trip (maps, SMS, payments, support, insurance) before launch.

## 8. Release plan

| Phase | Length (estimate) | Outcome |
|---|---|---|
| 0 Validate | 6 weeks | 20 driver and 20 rider interviews, 3 partner letters of intent, legal opinion |
| 1 MVP | 16 weeks | Abuja pilot: own drivers plus one EV fleet |
| 2 Partners | 12 weeks | Handshake with 2 more operators, fleet portal |
| 3 Scale | ongoing | Lagos, delivery, other countries |

## 9. Risks

| Risk | Effect | Response |
|---|---|---|
| Large platforms refuse | Less supply | Start with EV fleets and independents |
| Chicken-and-egg liquidity | Unfilled requests | Launch in one zone (airport and business district) |
| Regulation or licence | Blocked launch | Legal opinion in phase 0 |
| Fake drivers, GPS spoofing | Harm, fraud | Verification, device checks, anomaly detection |
| Thin margin | Cash burn | Partner fees, B2B demand, cost budgets |
| Partner leaks or misuses data | Breach, fines | Minimum data sharing, contract, audit |
