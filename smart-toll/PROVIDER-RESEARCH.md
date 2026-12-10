# Provider Research: Smart Toll Phase 2

Task: DX-T2-SMART-TOLL-PHASE-2. Checked on 9 Dec 2026 (2569) using public sources only.
We did not log in to any account, did not send any plate or card number to any provider, and did not call any provider endpoint.

## Summary

None of the three providers has an official API, a developer program, or delegated consent (OAuth) that lets a third party such as Dash X connect a user's account.
In Phase 2 we therefore built the connection architecture with a **read-only partner connector** (OAuth 2.0 + PKCE), which stays **disabled** until a provider issues an endpoint and client credentials.
Until then, real data comes in through channels the user controls: **statement import, manual entry, and opening official pages**.

| Item | Easy Pass (EXAT) | M-Pass (DOH) | M-Flow (DOH) |
|---|---|---|---|
| Development order (Phase 2) | 1 | 2 | 3 |
| Official API / OAuth for third parties | Not found | Not found | Not found |
| Live connection to a real account in Phase 2 | No (needs a partnership) | No | No |
| Fallback that works now | Statement import (CSV/JSON), manual entry | Statement import, manual entry | Trip-based alerts, manual entry, official lookup link |
| Code ready to hand to Team 1 | Ready (manual/statement mode) | Ready (manual/statement mode) | Ready (alert mode) |

## 1. Easy Pass (EXAT / การทางพิเศษแห่งประเทศไทย), Priority 1

**Supported channels**
- EXAT Portal app (iOS/Android) and the member website at `member-thaieasypass.exat.co.th` / thaieasypass.com, where the account owner logs in with email and password.
- Partner banks such as ttb touch "My Car" and Krungthai (automatic top-up). These are private partnerships and are not open to the public.
- Easy Pass Plus: an upgraded Easy Pass card can pay M-Flow lanes, deducted from the Easy Pass balance (Autospinn, Jun 2025).

**Data that is actually reachable (by the account owner)**
- Balance, card list, plate linked to each card, usage history (date and time, plaza, amount, balance after the pass), top-ups, and M-Flow registration status.
- Reading the member website confirms these fields exist. A community Home Assistant integration (`ha-easypass-th`) reads them by **logging in with the user's password and calling internal `/eservice/...` endpoints with a session cookie**.

**Data that is not yet reachable (by Dash X, through an authorized channel)**
- Every item above. There is no API, OAuth, or published data-export file.

**Authorized authentication method**
- None for third parties. The only path is the owner logging in to EXAT's own website or app.
- Dash X **does not use** the community approach (storing the password, automating login, or calling internal endpoints) because:
  1. It requires storing the password and session, which the owner's rules forbid.
  2. The endpoints are not an official API, and EXAT has not given permission.
  3. It risks breaching the terms of service and the Computer Crime Act.

**Provider limitations**
- The data model may change when Easy Pass Postpaid starts (planned for April 2027, per InfoQuest).
- The statement export format has not been confirmed.

**Real-world test results**
- No real account was tested; we had neither authorization nor a test account.
- We only tested simulated data in the format of a proposed partner API, plus a provisional statement layout.

**Needed from the account owner / project owner**
1. A real statement or usage export, with personal details masked, so the parser can be adjusted.
2. A formal request to EXAT for partner API access, proposing OAuth 2.0 + PKCE with read-only scope (see PHASE-2-ARCHITECTURE.md §6).

**Readiness for Team 1:** The API contract is ready. The UI must show the status "manual-import / provider-unavailable" and offer a "นำเข้า Statement" (import statement) button.

## 2. M-Pass (DOH / กรมทางหลวง), Priority 2

**Supported channels**
- M-Pass app (latest version 6.1.x, Feb 2026). It shows balance and usage history, has a "Statement" menu (selected items, since v5.0.8), supports top-up by card, lets the owner request a second tag, and from v6 can register an M-Pass card to pay M-Flow.
- Registration is through the M-Pass website or the app.
- Hotline 1586.

**Data that is actually reachable (by the account owner)**
- Balance, usage history, top-ups, and statements, all inside the app.

**Data that is not yet reachable (by Dash X)**
- Everything above, automatically. There is no API, and we found no public web portal for viewing history.

**Authorized authentication method**
- None for third parties.

**Provider limitations**
- Data lives mainly in the app.
- The statement file format (PDF or image) has not been confirmed. The importer currently supports only CSV/JSON.

**Real-world test results**
- No real account was tested. We tested a provisional statement layout and simulated data.

**Needed from the owner**
1. A real statement exported from the M-Pass app, with personal details masked.
2. A partnership request to DOH, which can cover both M-Pass and M-Flow in one request.

**Readiness for Team 1:** Ready in manual/statement mode, to the same standard as Easy Pass.

## 3. M-Flow (DOH / กรมทางหลวง), Priority 3

**Supported channels**
- New MFlowThai app and website launched 6 Jan 2026 (2569). Registration needs only plate, vehicle type, brand, and colour. Login is by **OTP to the owner's phone**.
- Now covers M81 (Bang Yai to Kanchanaburi) in addition to M9.
- Payment by credit/debit card, bank deduction, M-Pass, or Easy Pass (Plus).
- Public plate lookup page (mflowthai.com). On 9 Dec 2026 our tooling could not read the site's robots.txt, so we did not open that page.
- LINE @mflowthai, hotline 1586.
- Watch for SMS phishing that impersonates M-Flow.

**Data that is actually reachable (by the account owner)**
- Registered vehicles, usage, outstanding amounts, payment status, payment history, and the 7-day payment rule.

**Data that is not yet reachable (by Dash X)**
- Account data and the plate lookup, automatically. Automating the lookup requires written permission from DOH.

**Authorized authentication method**
- OTP on the provider's own app or website, by the owner only. There is no delegation to third parties.

**Provider limitations**
- Bills can take about 1 day to appear.
- The plaza list changes as coverage expands (M81 was added). The default plaza list in `providers/mflow.js` covers M9 only and **must be updated with DOH's list**.

**Real-world test results**
- No real account was tested. We tested trip-based inference, a simulated partner API (bills, payments), and settlement through Easy Pass Plus.

**Needed from the owner**
1. The official M-Flow plaza list, including M81.
2. A partnership request to DOH.
3. A tester who has a real account and consents to its use.

**Readiness for Team 1:** Ready in alert mode. Trip-inferred items show `confidence: possible` and must not display an amount until the user confirms it.

## Sources

- [EXAT Portal on Google Play](https://play.google.com/store/apps/details?id=th.co.exat.android.exatportal&hl=en)
- [EXAT Portal on the App Store](https://apps.apple.com/nz/app/exat-portal/id1295736283)
- [ha-easypass-th (community integration; shows the login-and-scrape method that Dash X does not use)](https://github.com/thititongumpun/ha-easypass-th)
- [Autospinn: Easy Pass Plus (Jun 2025)](https://www.autospinn.com/2025/06/what-is-easy-pass-plus-143387)
- [M-Pass on the App Store](https://apps.apple.com/us/app/m-pass/id1201152421)
- [PostToday: new M-FLOW version, 6 Jan 2569](https://www.posttoday.com/smart-city/736019)
- [MGR Online: DOH and EXAT link Easy Pass / M-Pass card payments for M-Flow](https://mgronline.com/business/detail/9650000015495)
- [tnews: warning about SMS impersonating M-Flow](https://www.tnews.co.th/social/social-news/647214)
- Phase 1 report DX-T2-SMART-TOLL-001 (internal)
