# Partner handshake: how other apps connect

## 1. Three levels of connection

| Level | Needs | What works | Example |
|---|---|---|---|
| A. Full handshake | Partner agreement and our API (or theirs, via adapter) | Quotes, orders, status, settlement, both directions | EV fleet, local operator, an open network |
| B. Data link | The partner's official API and the fleet owner's own credentials | Drivers, vehicles, online state, ride history, earnings view. **No order acceptance** | Bolt Fleet API, Yandex fleet API |
| C. Hand-off | A link the publisher documents | We open their app. We see no price, status or fee | Fallback only |

We do **not** build a level using accessibility services, screen reading, auto-tapping, shared passwords or reverse-engineered endpoints.

So for Bolt and inDrive today: level B at most for Bolt, nothing confirmed for inDrive, until they sign an agreement.

## 2. Handshake lifecycle

1. Apply: company papers, operator licence, insurance, data agreement.
2. Sandbox keys issued.
3. Certification tests: signature, idempotency, state order, cancellation, settlement.
4. Production keys, rate limits, commercial terms.
5. Monitoring: fill rate, cancellations, complaints. Breach of standard pauses the partner.

## 3. Request signing

```
X-Partner-Id: evfleet
X-Timestamp: <unix seconds>
X-Signature: hex( HMAC_SHA256( secret, timestamp + "." + METHOD + "." + path + "." + rawBody ) )
```
Requests older than 5 minutes are refused. `partnerRef` makes order creation idempotent.

## 4. Verbs (mapped to Beckn ideas)

| Beckn | Ours | Direction |
|---|---|---|
| search / on_search | quote request and offers | to supply partner |
| select, init, confirm | order | either |
| status / on_status | status call and webhooks | either |
| cancel | cancel | either |
| (settlement) | statements | scheduled |

Implemented in the prototype (all signed, under `/v1/partner/`):

| Call | Purpose |
|---|---|
| `POST drivers` | Register a driver with your own `ref` |
| `POST drivers/{ref}/presence` | `online`, `busy` (on your own job), `location`. Send at least once a minute |
| `GET events?after={seq}` | Offers and order updates, oldest first |
| `POST orders` | Send us an order |
| `GET orders/{id}` | Status. For orders you sent, includes the PIN for your customer |
| `POST orders/{id}/respond, arrived, start, complete` | Your driver's steps, with `driverRef` |
| `POST orders/{id}/cancel`, `sos` | Cancel, or raise an alarm |

The same messages are also posted to your web address if operations sets one. They are signed like your requests (`timestamp.POST.path.body`), retried six times with growing gaps, and can be sent again from the partner desk. Only HTTPS addresses are accepted (HTTP on this computer for testing), and redirects are not followed.

A new partner starts in **testing**: its drivers and orders only meet each other. Going live sends drivers registered while testing to review. The partner desk at `/partner` shows setup steps, keys, drivers, messages and the statement (CSV).

**Try it:** start the demo, run `node apps/partner-demo/app.js`, open http://localhost:4200, then approve its driver in Operations → Queue.

Not built: asking partners for quotes (our price is used when their driver takes a job), partner-supplied driver documents, live driver positions in messages to the ordering partner, automatic settlement.

## 5. Commercial terms to put in every contract

Who owns the rider, who handles complaints, who is insured during the trip, fee split within the 10% cap, settlement timing, data use and deletion, no poaching clause, termination and data return.
