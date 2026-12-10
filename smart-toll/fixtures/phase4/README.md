# Phase 4 fixtures — SYNTHETIC

Every file here is **made up by Team 2**. Names, ID numbers, addresses, card numbers, OBU numbers,
plates, plazas and amounts are fictitious.

- `exat-usage-report.synthetic.txt` and `exat-card-list.synthetic.txt` copy only the **layout** of real
  EXAT E-Service documents (column order, labels, page footer), which the project owner showed Team 2 on
  10 Dec 2026. The real documents were used for local validation only and are not stored in this repository.
- `notifications.synthetic.json`: notification and SMS texts. **No real provider notification has been
  seen yet**, so these templates are guesses. The parser marks every result `templateVerified: false`.
- The synthetic PDF used by the tests is generated at test time (`test/pdf-fixture.js`). It has no
  embedded font, only ToUnicode maps, and is used to exercise the text extractor.
