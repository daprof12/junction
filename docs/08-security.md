# Security and privacy

Baseline: OWASP ASVS L2, OWASP MASVS for mobile, NDPA 2023 with GAID 2025.

## 1. Threat model (main items)

| Threat | Example | Control |
|---|---|---|
| Account takeover | SIM swap, OTP theft | Device binding, step-up for payout changes, OTP rate limits |
| Fake driver | Borrowed or bought account | NIN and licence check, liveness selfie at random go-online |
| GPS spoofing | Fake queue position | Mock-location detection, speed checks, device attestation |
| Partner impersonation | Forged orders | HMAC or mTLS, timestamp, nonce, key rotation, IP allow-list |
| Replay | Resent signed request | 5-minute window plus nonce or unique partner reference |
| Broken object access | Reading another trip | Ownership check on every object |
| PIN guessing | 0000 to 9999 | 5 attempts, then support |
| Fare fraud | Client sends its own price | Server computes; offer bounded |
| Payment fraud | Fake transfer alert | Only provider webhooks mark paid, signature verified |
| Data scraping | Harvest driver data | Rate limits, masked numbers, minimal fields |
| Insider abuse | Staff tracking a person | Least privilege, access reason, immutable audit |
| Denial of service | Flood | CDN, WAF, quotas, queue shedding |
| Physical safety | Assault, kidnapping | Verified identity, PIN, trip share, SOS, anomaly alerts, human response 24/7 |

## 2. Controls

- TLS 1.2+ everywhere; encryption at rest; field encryption for NIN and documents.
- Secrets in a managed vault; none in the repository; rotation every 90 days.
- Short-lived access tokens, rotating refresh tokens, secure device storage.
- Card data never touches our servers (provider-hosted fields keep PCI scope small).
- Dependency, secret, container and code scanning in CI; signed builds; SBOM.

## 3. Privacy

- Before answering, a driver sees the passenger’s first name and driver-given rating only. Surname, phone and emergency contacts are never in the request.
- A company sees its drivers' trips, reports and SOS alerts only for the time they held its car. It gets the area of each pickup and drop-off, never the address, and never the passenger's name or phone.
- Partners receive only what fulfilment needs: first name, pickup, drop-off, masked phone.
- Location precision drops after 90 days; trip records kept per legal retention (set with counsel); documents deleted when no longer required.
- Consent and notice in plain language; rights to access, correct, delete.
- Before launch: register with the NDPC if classed as of major importance, appoint a DPO, run a DPIA, write cross-border transfer terms, and a breach plan with the statutory deadline confirmed by counsel.

## 4. Incident response

Severity 1 (safety or data breach): page on-call and safety lead, contain within 1 hour, preserve evidence, notify regulator and people affected within legal time limits, publish a review within 5 days.

## 5. Prototype limits (do not deploy publicly)

There is no SMS provider. In the demo (`--demo`) sign-in codes are shown on screen, so phone numbers are not proven; without `--demo` nobody can sign in with a phone number until a provider is connected. Sessions last 30 days and are kept in browser storage; personal data is saved unencrypted in the database `data/junction.db` (and in `junction.json.imported` until that old copy is deleted); uploaded identity documents are encrypted with a key that sits beside the data unless `DOCUMENT_KEY` is set, and are not virus-scanned; car chat is stored unencrypted and unmoderated; the audit log sits in the same editable database; live operations shows driver and rider phone numbers; a follow link works for anyone holding it (location only while the trip runs); no automatic identity checks; no TLS; the counts that slow down guessing are kept in memory, so they start again with the server; account deletion keeps trip money records and does not reach backups; no retention schedule; an SOS shows on the desk and, without the details, to the driver’s company, but no one is guaranteed to be watching; nothing is sent to the police automatically: staff call 112 or a station, hand over the report and record who took it; SOS records and copies of police reports stay after an account is deleted and have no retention limit yet (set with counsel).

## Sign-in protections (implemented)

- Codes: single use, 5 minutes, few tries, a limit on codes for one number, and 40 codes per address in 10 minutes. Desk, insurer, workshop and partner sign-in stop after 10 wrong keys per address in 10 minutes, so a stranger cannot lock our team out.
- Behind a proxy set `TRUST_PROXY=1`. Otherwise every visitor shares the proxy's address and its limits.
- **Sign out** ends that session on the server, and **Sign out of all devices** ends every session of that account. Suspension, deletion and a changed staff key also end access.
- Set `SESSION_SECRET` on a live server. Without it everyone is signed out at each restart, and the server says so when it starts.
- During a ride a notification shows the chat message on a locked screen, as other messaging apps do.
- SOS stays on screen, above the menu, for the whole ride.

## Calls between passenger and driver

- In-app calls: only a passenger and their driver while the ride is running. On a shared ride each passenger can call the driver and the driver can call each passenger, one call at a time; passengers cannot call each other. The server passes the connection details and never carries or records the sound. Production needs STUN and TURN servers (`ICE_SERVERS`, with credentials) for calls across mobile networks.
- Phone calls: the prototype shows the real number, only while a driver is on the ride, and never on a shared ride. Before launch this must go through a number-masking provider.

## Operations team access (implemented)

Each team member signs in with their own access key. Only a hash of the key is stored, and it is shown once. The server checks the role on every request, and removing access, changing a role or issuing a new key ends earlier sign-ins at once. The audit log records who did what.

| Role | Can open |
|---|---|
| Administrator | Everything, including staff |
| Verification officer | Documents, company and driver verification, user list |
| Safety and support | SOS, trip reports, support, live trips, suspend and restore accounts |
| Fleet manager | Managed fleet |
| Finance | Managed fleet (view), payments and payment settings, pricing, reports |

The key the server prints is the owner key, for first setup and recovery. In production set ADMIN_KEY, keep it offline and give each person their own key.

A suspended rider cannot book but keeps history, support and SOS. A suspended driver goes offline and gets no offers; a trip already accepted is finished. Suspension follows the phone number, so re-registering does not lift it.

**Settings:** each section needs its own permission: payments for finance, desk security for whoever manages the team, notices for whoever sends messages, the rest for administrators. Every value has a lower and upper limit that the server enforces. Every change is logged as old → new with the person's name, and a reason is required for payments, trips, sign-ups, safety and desk security. Keys such as Paystack's stay on the server and are never sent to the page. `GET /v1/config` is open to everyone and holds only what the apps show anyway: contact details, what is switched on, the emergency number and the notice.

**Desk sign-in:** ends after 24 hours (1 to 720, set under Desk security). Signing out an unused desk and access keys that run out are off until someone sets them. The idle sign-out runs in the page; the 24-hour limit and key expiry are enforced by the server.

**Closed sign-ups:** a new phone number is refused only after its code is right, so the page does not reveal who has an account.

Not yet in place: two-factor sign-in for staff.

## Contract photos, signatures and decisions (implemented)

- Handover and receipt photos can be opened only by the driver and company of that contract, and by desk staff who may see fleets or safety. The company role must be finance or manager.
- The app makes each photo smaller before sending it, which also removes the place and time stored inside it. The server does not remove these itself, so a photo sent straight to the API keeps them.
- Signing checks the typed name against the driver's account and keeps the name, the time and the version signed. It proves the signed-in account agreed, not who held the phone.
- Payment and deposit decisions need a reason and the safety area. Each is written to the audit log with the person who made it.

## Insurance, repairs and ownership papers (implemented)

- **Photos** of accidents, claims and repairs are opened only by the driver who sent them, the insurer or workshop on that case, and desk staff who may see fleets. The car owner sees the workshop’s photos, not the accident’s.
- **Insurers and workshops** can act only on their own policies, claims and jobs. They get the driver's first name and phone only while a case is open.
- **Money decisions** (premiums, prices, charges, the driver's share, the price limit) need the money permission or the fleet permission, and each is written to the audit log.
- **A charge on a driver** always has a reason, and the driver can ask for it to be looked at. Someone else than the person who made the charge should decide; the screen says so but the server does not enforce it.
- **Signing for papers** fails if the list changed after the driver opened it.
- **Notifications** are encrypted so that only the receiving browser can read them, but they show on a locked screen. They can contain the plate, workshop and amount. Each says what kind it is. Ride requests, calls, messages and SOS alerts are sent as urgent, and a ride request is dropped after 15 seconds. Sound and vibration choices stay on the person’s device and are never sent to us.
- **Accident reports** can say that someone was hurt. This is health information: agree how long it is kept before real use.

## Installed apps (implemented)
- The background worker (`sw.js`) keeps three public files on the phone: the no-connection page, its script and the styles. It never keeps names, trips, messages or money.
- Each app is limited to its own page, so a link to another site opens in the browser, with its address shown.
- Installing needs HTTPS. Only `localhost` is allowed without it.

## Location and trip links (implemented)
- The phone is asked for its location only when a driver goes online, a passenger chooses “Use my current location”, or someone sends an SOS. It is not asked for on opening.
- A driver's place is sent only while they are online, and stops when they go offline.
- The last five destinations are kept on the passenger's phone only, and are removed when they sign out.
- A trip link shows the first name, car, plate, live place and arrival time. It has no phone number, PIN, price or trip number, and shows no place or car once the trip ends. Anyone who has the link can open it.
- The driver's location is what their phone says. A false location is not detected yet; operations can see when a trip was ended far from the drop-off.
- Company colours and styles are checked against a fixed list, and logos are pictures only.
