# Junction (working name)

One rider app and one driver app for every taxi operator that connects. Nigeria first.

## Run

```powershell
npm run demo
```

Open <http://localhost:4173>. Demo mode adds bot drivers, so the rider app works alone. To play both sides yourself, run `npm start`, open `/driver` and `/rider` in two tabs, sign up as a driver, approve yourself on `/admin`, then go online.

Sign in with any phone number; the demo shows the 6-digit code on screen because no SMS is sent. Records are saved to an SQLite database, `data/junction.db`, and uploads to `data/uploads`. To start afresh, stop the server and delete the files starting `junction.db`; to back up, stop it and copy the `data` folder. The server also keeps a daily copy of the database for two weeks in `data/backups`. Set `DATA_FILE` to an empty value to keep nothing. Records from an earlier `junction.json` are moved in on first start, and the old file is renamed to `junction.json.imported`; delete it once you are happy. Needs Node 22.13 or newer; no packages to install.

```powershell
npm test
```

## Companies, car dealers and operations

- `/service`: insurers and workshops. Operations issues their portal keys under Fleet. See [the fleet document](docs/11-fleet-platform.md), section 20.
- `/partner`: a partner company's desk. With the demo running, `node apps/partner-demo/app.js` starts a test partner app on <http://localhost:4200>.
- `/company`: register, add vehicles, publish work plans, approve drivers, record payments.
- `/admin`: verify companies and drivers, handle SOS alerts and support. The admin key is printed in the server window, or set `ADMIN_KEY`. Settings holds payments, trip rules, sign-ups, safety numbers, notices and a list of what is still missing before launch; Reports shows how the business is doing.
- New drivers and companies upload documents (driver: Account; company: shown while waiting, then Settings). `/admin` approves each file before the person. Uploads are encrypted on disk with a key kept in `data/document.key`, or with `DOCUMENT_KEY` if you set it (keep it apart from the data). Without the key the files cannot be opened.
- Shared rides: the rider picks **Share**; the driver ticks "Accept shared rides". To see two passengers, use a second browser or a private window.

The assistant answers from built-in help. For AI answers, install Anthropic's library and set your own API key before starting. Questions and a few account facts are then sent to Anthropic and billed to your account.

```powershell
npm install @anthropic-ai/sdk
```

```powershell
$env:ANTHROPIC_API_KEY = "your-key"
```

## What is real and what is not

| Works in this prototype | Not built yet |
|---|---|
| Quotes across operators, bounded price offers | Native Android and iOS apps |
| Offer, accept, PIN start, complete, cancel | SMS delivery of sign-in codes, identity and document checks |
| One-driver-one-job lock, offer timeout, EV range check | A database server that several copies of the app can share (records are in one local SQLite file) |
| Commission split with 10% cap | Payments and payouts |
| Phone sign-in, trip history, ratings, trip reports, driver earnings | Payouts |
| Operations: live trips, cancel a stuck trip, price changes, partner suspension and shares, audit log | Separate staff logins for operations |
| Shared rides: seat booking, matching, per-passenger PIN, car chat, ID-checked option, trip link | Gender preference, live traffic routing |
| Profiles, saved places, account deletion, company staff roles | Phone number change, deleting a company account |
| Document upload, human review, expiry blocking | Automatic checks against NIN, licence or CAC registers, face matching, virus scanning |
| Two-way partner connection: drivers, offers, trip steps, signed messages, partner desk, test partner app | Asking partners for quotes, automatic settlement |
| Bonus campaigns, vehicle requirements, raise price, package delivery with drop-off code | Recipient tracking, photo proof, multi-stop, driver counter-offers |
| SOS on admin and company screens | A staffed response team, automatic SMS or push |
| Company sign-up, review queues, vehicles, work plans, contracts, payment records, support desk | Real identity checks, money collection |
| Live map of Abuja's real streets, routes and times by road, the phone's own location, turn-by-turn directions with voice for drivers | Live traffic, cities other than Abuja, location while the driver app is closed |

**No connection to Bolt, inDrive, Uber or ProTaxi exists.** Operators shown in the demo are fictional. See [the handshake document](docs/10-partner-handshake.md).

## Documents

1. [Market research](docs/01-market-research.md)
2. [PRD](docs/02-PRD.md)
3. [SRS](docs/03-SRS.md)
4. [Process flows, journeys, screens](docs/04-flows-and-journeys.md)
5. [UX research and design system](docs/05-ux-research-and-design-system.md)
6. [Architecture](docs/06-architecture.md)
7. [Technical design](docs/07-TDD.md)
8. [Security](docs/08-security.md)
9. [DevOps, CI/CD, scaling](docs/09-devops-scaling.md)
10. [Partner handshake](docs/10-partner-handshake.md)
11. [Company and car dealer platform](docs/11-fleet-platform.md)
12. [Development chat](docs/development-chat/README.md): how it was built, in our own words. `npm run chat` adds new chats

## Online payments (Paystack)

Without a key, wallets take bank transfers that finance confirms by hand. To turn on Paystack, create a file named `.env` in this folder (git ignores it) with your **test** secret key:

```
PAYSTACK_SECRET_KEY=sk_test_your_key
```

Restart the server. The console says whether Paystack is on. The demo refuses a live key, because it shows sign-in codes on screen.

In the Paystack dashboard:

- **Webhook URL:** `https://your-domain/v1/webhooks/paystack`. Paystack cannot reach `localhost`, so on your own computer a payment is confirmed when the person returns to the app, or with **Check payment**.
- Set `PUBLIC_URL=https://your-domain` so people are sent back to the right address.
- Payouts come from your Paystack balance. Paystack may ask for a one-time code for each; the finance screen accepts it.

Never put a key in the code or send it in a chat.
