# Technical Design Document (TDD)

## 1. Data model (production)

```mermaid
erDiagram
  USER ||--o{ ORDER : requests
  DRIVER ||--o{ ORDER : fulfils
  PARTNER ||--o{ DRIVER : supplies
  PARTNER ||--o{ ORDER : sends
  DRIVER }o--|| VEHICLE : drives
  QUOTE ||--o| ORDER : becomes
  ORDER ||--o{ ORDER_EVENT : has
  ORDER ||--o{ OFFER : has
  ORDER ||--o| LEDGER_ENTRY : settles
  ORDER ||--o{ INCIDENT : raises
```

| Table | Key columns | Constraint |
|---|---|---|
| orders | id, state, class, fare_kobo, rider_id, driver_id, source_partner, partner_ref, idem_key, version | unique(rider_id, idem_key); unique(source_partner, partner_ref) |
| offers | order_id, driver_id, expires_at, outcome | one open offer per order and per driver |
| drivers | id, partner_id, status, verified_at, rating, acceptance | |
| vehicles | plate, class, is_ev, range_km | unique(plate) |
| ledger_entries | order_id, fare, driver_net, platform, partner, levy | unique(order_id); parts sum to fare |
| order_events | order_id, seq, type, actor, at, data | append only |

Concurrency: `UPDATE orders SET ... WHERE id=? AND version=?`. Zero rows means someone else won.

## 2. API

| Method and path | Who | Purpose |
|---|---|---|
| POST /v1/quotes | rider | Price options |
| POST /v1/orders (Idempotency-Key) | rider | Create order |
| GET /v1/orders/:id | rider, driver | Status |
| POST /v1/orders/:id/cancel | rider | Cancel |
| POST /v1/orders/:id/sos | rider, driver | Incident |
| POST /v1/drivers/:id/presence | driver | Online, location, battery |
| GET /v1/drivers/:id/state | driver | Current offer or ride, earnings |
| POST /v1/drivers/:id/offers/:orderId | driver | accept or decline |
| POST /v1/orders/:id/arrived, /start, /complete | driver | Progress |
| POST /v1/partner/orders | partner | Push an order |
| POST /v1/partner/drivers | partner | Register or update supply |
| GET /v1/partner/orders/:id | partner | Status |

The prototype signs a session token per rider and driver at `POST /v1/sessions`. **That is a demo login with no identity check**, and it answers "not found" unless the server runs with `--demo`. People sign in with `POST /v1/auth/start` and `/verify`, and `POST /v1/session/end` signs out (`everywhere: true` for all devices).

## 3. Algorithms

### 3.1 Fare

```
km      = road_distance(pickup, dropoff)
minutes = duration(pickup, dropoff)
raw     = base + per_km*km + per_min*minutes
fare    = round_to_50_naira(max(minimum, raw) * surge)     surge in [1.0, 1.5]
offer   : 0.85*fare <= rider_offer <= 1.30*fare
```
Rates are per city and class. Values in the code are placeholders, not market prices.

### 3.2 Candidate filter

online AND verified AND no live offer or ride AND class matches AND within radius AND location fresh (< 60 s) AND (not EV OR range_km >= 1.2 * (pickup_km + trip_km)) AND not already declined this order.

### 3.3 Score (higher is better)

```
score = 0.50*proximity      1 - pickup_km/radius
      + 0.20*reliability    acceptance rate
      + 0.15*rating         (rating-3)/2
      + 0.15*idle_fairness  min(idle_minutes/30, 1)
      + newcomer_boost      0.10 * max(0, 1 - completed_trips/50)
```
The newcomer boost helps new drivers and new EV fleets earn a first history. It decays to zero and can never outweigh a much closer car. Publish the factors to drivers. No paid ranking.

### 3.4 Offer loop

Radius 2, 4, then 8 km. Best candidate gets a 15 s exclusive offer; the driver is locked. Decline or expiry releases the lock and excludes that driver for this order. While the order is SEARCHING it is retried every second; after 120 s without acceptance it becomes NO_DRIVER.

**Later:** batch matching every 2 to 4 s with min-cost assignment (Hungarian or auction) once there is enough volume; H3 cells for demand forecasting and heat maps.

### 3.5 Multi-source lock

One lock per driver covers all sources connected through us. We cannot set a driver offline inside an app that has not integrated; the driver app says so.

### 3.6 Commission split

```
levy      = city_levy
platform  = own order ? 8% : 3%
partner   = partner_rate (supply or demand side)
partner   = min(partner, 10% - platform)        enforce the cap
driver    = fare - platform - partner - levy     integer kobo
```

### 3.7 Anomaly checks (later)

Impossible speed between pings, mock-location flag, route deviation over 500 m, stop over 4 minutes, repeated same rider-driver pairs, request-and-cancel bursts.

### 3.8 ETA (later)

Start with routing-engine time; correct with a model trained on completed trips by hour, zone and weather.

## 4. Errors and reliability

JSON errors `{error:{code,message}}`. 400 input, 401 auth, 403 wrong owner, 404, 409 state conflict, 429 rate. Clients retry writes with the same idempotency key. Webhooks: exponential backoff up to 24 h, then dead-letter and alert.

## 5. Test strategy

Unit (pricing, split, state machine), integration (race on accept, idempotency, signature), contract tests per partner in sandbox, load (k6: 50 orders/s), chaos (Redis loss, partner timeout), security (OWASP ASVS L2, pen test), device tests on low-end Android.
