# Market research: taxi and e-hailing apps (Nigeria first)

Research date: December 2026. Method: desk research from public web sources. No user interviews, no access to any company's private data.

**Confidence labels:** *Reported* = found in press or a company page. *Unverified* = single or weak source. *Judgement* = our own analysis.

## 1. The five facts that shape the product

1. **Uber left Nigeria on 2 September 2026** (Reported). Uber cited a business review and gave no detailed reason. Do not plan an Uber integration for Nigeria.
2. **Drivers are in open conflict over take rates** (Reported). A Lagos union (AUATON) struck in October 2026 and asks for a 10% commission cap. Bolt cut its commission to 15% in Lagos and Abuja on 27 November 2026 (20% elsewhere). inDrive is reported at about 10% or less.
3. **New EV supply is arriving without demand** (Reported / Judgement). ProTaxi launched in Abuja with a reported 1,000 EVs. Ridesmash announced an EV plan. Keeping an EV busy all day is the hard part.
4. **The big platforms give no way to pull and accept their orders** (Reported). Bolt's Fleet API is read-only fleet and reporting data (drivers, vehicles, online state, ride history). Bolt's Nigeria service-provider terms restrict scraping and reverse engineering. Uber's API terms bar aggregating its data with competitors'.
5. **Aggregation works when suppliers opt in** (Reported). In China, aggregation platforms' share of ride orders grew from 7% (2019) to 31% (2024). India's open networks (Beckn protocol, ONDC, Namma Yatri) let buyer and seller apps transact through a shared protocol.

**Consequence.** We can be the centralised app for every operator that **signs up and connects**. We cannot silently load Bolt or inDrive orders into our app. Doing so with bots, screen readers or reverse-engineered endpoints would break their terms, risk drivers' accounts and expose us legally. See [10-partner-handshake.md](10-partner-handshake.md).

## 2. Nigeria

| Item | Finding | Confidence |
|---|---|---|
| Market size | About US$450M; one forecast US$879M by 2031 | Unverified (estimates vary) |
| Leader | Bolt; estimates of share before Uber's exit vary from about 60% upward | Unverified |
| Challenger | inDrive, fare negotiation, low commission | Reported |
| State-backed | LagRide (Lagos), 2,000+ leased vehicles | Reported |
| Others | Rida, ProTaxi (EV, Abuja), Ridesmash (EV, announced), Zuid Energies airport EV pilot | Reported / Unverified |
| Regulation | Lagos e-hailing guidelines: operator licence, per-trip levy, driver LASDRI card and badge, data access for the state. Published fee figures conflict | Unverified figures |
| Airports | FAAN tightened e-hailing access in mid-2026 and requires commercial operators to register | Reported |
| Data protection | Nigeria Data Protection Act 2023 plus GAID 2025 (registration, DPO, breach notice, cross-border rules) | Reported |
| Driver pressure | Fuel cost after subsidy removal, daily remittance on leased cars, booking fees | Reported |
| Rider pain | Fare raised after acceptance (inDrive), extra charge above quote (Bolt), longer waits in strikes | Unverified anecdotes |

## 3. Global landscape

| Region | Main apps | What they do well |
|---|---|---|
| Global | Uber | Matching at scale, safety tooling, upfront price |
| Africa | Bolt, inDrive, Yango, Little (East Africa), Gozem (Togo+), SafeBoda, LagRide, Rida | Low cost, motorbikes and tricycles, driver financing |
| China | DiDi; Amap, Meituan, Tencent aggregators | Aggregation marketplaces |
| SE Asia | Grab, Gojek | Super-app, payments, delivery |
| India | Ola, Uber, Rapido, Namma Yatri | Open network, flat driver subscription |
| Europe / MENA | Bolt, Freenow, Careem, Cabify, Yango, Heetch | Licensed taxi integration, fleet accounts |
| Americas | Uber, Lyft, 99 (Brazil), Cabify, inDrive | Scale; in the US, third-party helper apps face deactivation warnings from Uber/Lyft |

This list covers the main operators, not every taxi app in the world. A complete per-country register should be a maintained partner-pipeline database, not a one-off report.

## 4. Strengths, weaknesses, and what we take

| App | Strength | Weakness | What we build |
|---|---|---|---|
| Bolt | Liquidity, cheap fares, many cities, fleet API | Take rate disputes, extra-charge complaints, strikes | Locked fare, itemised receipt, published take cap |
| inDrive | Price negotiation, low commission | Haggling is slow, fare changes, weak vetting complaints | Bounded offer (band around estimate), price frozen at acceptance, verified drivers |
| Uber | Upfront price, safety features, polish | Higher cost, left Nigeria | Safety kit: PIN start, trip share, SOS, anomaly check |
| LagRide | State backing, managed fleet, 24h support | Lagos only, lease obligations | Fleet portal with lease and earnings view |
| ProTaxi / EV entrants | Cheaper running cost | Low awareness, thin demand | Demand pooling, new-fleet boost, EV range-aware dispatch |
| Yango | Ride plus delivery plus lending | Newer in many markets | Order types beyond rides |
| Gozem / Little | Local payments, vehicle finance | Regional reach | Cash, transfer, wallet; finance partners |
| Namma Yatri | Open protocol, low driver fee | Needs network adoption | Beckn-style handshake |
| Amap (aggregator) | One search across many suppliers | Uneven supplier vetting | One search plus a strict vetting gate |

## 5. Who pays us, and why they would join

| Partner | Their problem | Our offer |
|---|---|---|
| EV fleet (ProTaxi type) | Idle cars | Orders from our riders and other partners, range-aware |
| Small local operator | No riders | Instant demand without marketing spend |
| Large platform | Unserved requests, thin zones | Overflow supply, opt-in, their brand shown |
| Hotels, airlines, employers | Need rides in many cities | One API |
| Independent drivers | Many apps, high fees | One inbox for connected sources, lower cap |

Honest risk: large platforms have little reason to join early. Launch must work with our own drivers plus EV fleets and small operators.

## 6. Open questions to verify before spending money

- Current Lagos, FCT and other state licence rules, and whether an aggregator needs its own licence (lawyer).
- ProTaxi, Ridesmash, Rida, LagRide appetite for integration (business development; none has been contacted).
- Payment partner split-settlement terms and CBN rules.
- Real driver multi-apping rate in Lagos and Abuja (field study; none found).

## Sources

- [Uber exit, Al Jazeera](https://www.aljazeera.com/news/2026/9/11/why-is-uber-pulling-out-of-some-african-markets)
- [Uber exit, ThisDay](https://www.thisdaylive.com/2026/09/03/uber-exits-nigeria-after-12-years-amid-3300-global-layoffs/)
- [Bolt commission cut, Nairametrics](https://nairametrics.com/2026/11/27/bolt-cuts-driver-commission-to-15-in-lagos-abuja/)
- [Driver strike, PM News](https://pmnewsnigeria.com/2026/10/12/strike-e-hailing-drivers-reject-low-fares-demand-10-commission-cap/)
- [Strike outcome, TechCrier](https://www.techcrier.com/2026/10/lagos-e-hailing-strike-ends-as-auaton.html)
- [ProTaxi launch, The Authority](https://authorityngr.com/2026/10/01/presidency-commends-promiseland-as-protaxi-rolls-out-1000-electric-vehicles-in-abuja/)
- [Ridesmash EV plan](https://www.thenewsacceleratornetwork.com/2026/03/ridesmash-bets-on-electric-vehicles.html)
- [Bolt Fleet API](https://developer.bolt.eu/fleet-integration/main/)
- [Bolt Nigeria service-provider terms](https://bolt.eu/en-ng/legal/rides/tnc-service-providers/) (section 10.6; only partly read verbatim)
- [Uber Developers, rider API terms](https://developer.uber.com/docs/riders/terms-of-use)
- [Namma Yatri source](https://github.com/nammayatri/nammayatri)
- [NDPC GAID 2025](https://ndpc.gov.ng/wp-content/uploads/2025/07/NDP-ACT-GAID-2025-MARCH-20TH.pdf)
- [China aggregation share, HKEX filing](https://www1.hkexnews.hk/listedco/listconews/sehk/2025/0625/11724284/sehk25061000139.pdf)
- [Splyt demand/supply marketplace](https://splyt.com/en/solutions/platforms-and-apps)
- [Third-party driver apps, The Rideshare Guy](https://therideshareguy.com/weekly-roundup-lyft-threatens-driver-deactivation-over-third-party-earnings-apps/)
- [Yandex fleet partner API](https://fleet.yandex.ru/docs/api/en/)
