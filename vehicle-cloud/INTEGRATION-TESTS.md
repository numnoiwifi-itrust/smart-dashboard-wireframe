# Rev.425 integration verification

Baseline: GitHub `main` at Rev.424 (`49e68b5`). Verification used isolated local processes. Firebase calls in the production checks used a mocked verifier. No live provider was contacted.

| Check | Result |
|---|---|
| Existing telemetry unit tests | 4 passed |
| Local production API checks | 12 passed. Covered missing, invalid and non-owner identity; Firebase revocation and emulator rejection; GAC disabled even with a registered reader; unknown providers; independent caching; safe provider errors; response filtering; CORS; and the read-only route surface. |
| Separate office Lab unit tests | 21 passed. The Lab suite and its state remain outside this repository. |
| Rev.425 local Wireframe and Lab backend | Passed end to end over loopback. Verified provider discovery, account challenge and verification, session restoration, vehicle selection, marked simulated telemetry, disconnect, and rejection of reads after disconnect. |
| Wireframe regression check | The Wireframe, service worker, and version metadata differed from Rev.424 only in revision markers. JavaScript syntax checks passed. |
| Python dependency audit | Hash-verified install. No known vulnerabilities reported in 44 installed packages. |
| Static and credential review | Bandit reported no findings in the changed Python backend. The credential scan of the repository tree flagged the existing Firebase web configuration key. The change preserves that configuration and adds no secret material. |

Live GAC readiness remains pending. The production app registers no adapters and rejects the GAC provider. Real Firebase authentication, provider authorization, and verification of vehicle data and units are outside these simulated checks.
