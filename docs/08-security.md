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

- Partners receive only what fulfilment needs: first name, pickup, drop-off, masked phone.
- Location precision drops after 90 days; trip records kept per legal retention (set with counsel); documents deleted when no longer required.
- Consent and notice in plain language; rights to access, correct, delete.
- Before launch: register with the NDPC if classed as of major importance, appoint a DPO, run a DPIA, write cross-border transfer terms, and a breach plan with the statutory deadline confirmed by counsel.

## 4. Incident response

Severity 1 (safety or data breach): page on-call and safety lead, contain within 1 hour, preserve evidence, notify regulator and people affected within legal time limits, publish a review within 5 days.

## 5. Prototype limits (do not deploy publicly)

Sign-in codes are shown on screen instead of sent by SMS, so phone numbers are not proven; sessions last 30 days, are kept in browser storage and cannot be revoked from the server; personal data is saved unencrypted in `data/junction.json`; uploaded identity documents are encrypted with a key that sits beside the data unless `DOCUMENT_KEY` is set, and are not virus-scanned; car chat is stored unencrypted and unmoderated; operations share one admin key, so the audit log cannot name the person, and it sits in the same editable data file; live operations shows driver and rider phone numbers; a follow link works for anyone holding it (location only while the trip runs); no automatic identity checks; no TLS; rate limits only on admin sign-in and the assistant; account deletion keeps trip money records and does not reach backups; no retention schedule; SOS shows on the admin and company screens, but no one is paged or guaranteed to be watching.
