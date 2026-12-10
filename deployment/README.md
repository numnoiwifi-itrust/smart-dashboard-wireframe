# Dash X secure Pages deployment

## Build and verify locally

Run from the repository root with Python 3.10 or later. Select a new output path outside the checkout.

```sh
python -B -m unittest discover -s deployment -p 'test_*.py'
python deployment/pages_artifact.py build --source . --output /path/to/new/dashx-pages
python deployment/pages_artifact.py verify --artifact /path/to/new/dashx-pages
```

The allowlist contains exact file paths. The builder copies those files into a temporary artifact, verifies the inventory, dependencies, revision and credential patterns, then moves the validated directory into place. The verifier rejects unlisted or missing entries, symlinks, Windows reparse points, hard links and mismatched image formats.

The client module `vehicle-cloud/vehicle-data.js` ships because the page and Service Worker load it. Other Vehicle Cloud files, GAC Bridge/Relay, AI Gateway, Native and Hybrid development code, Smart Toll internal source, documentation, tests, reports, Git metadata, environment files and backups stay outside the artifact. The live vehicle catalog is inline in `index.html`. The standalone catalog, briefing source SVGs and briefing design manifest have no runtime request in Rev.454. The six HYPTEC photo paths retain their existing PNG names and WebP bytes.

The scanner allows a single occurrence of the existing Firebase Web project identifier in its known configuration location. A different key or an additional occurrence fails validation. Firebase still depends on security rules, IAM, App Check and appropriate API restrictions. Provider-side checks complement the artifact scan.

## Production cutover after approval

1. Review the exact file inventory and test the candidate on the existing project path. Keep the manifest ID, Service Worker path and scope, revision, and browser storage contract.
2. After Project Owner approval, prepare a workflow-only commit over Rev.454. Select **GitHub Actions** as the Pages publishing source before pushing the workflow commit, so the legacy branch-root build does not publish the new internal setup files. Verify legacy Pages runs are clear before proceeding.
3. Confirm the full workflow-only commit SHA on the original repository's main branch and dispatch manually with the approved full SHA and revision 454. The build checks the checkout SHA and revision before packaging. It uploads only the verified artifact. The separate deploy job has Pages and OIDC write permissions for the github-pages environment. Official actions are pinned by SHA.
4. Verify the deployed SHA, original HTTPS URL, and revision, then test update detection, Service Worker, offline launch, and stored settings. Check that each representative internal file path returns HTTP 404 or 410 anonymously, including with a cache-busting query. Keep Rev.455 separate until those production checks pass.
5. Keep repository visibility separate. Confirm the GitHub plan and Team 2 HOME/OFFICE access before any later conversion to Private.

## Rollback

Record the approved, allowlisted deployment SHA and retain its artifact or reviewed workflow run. Roll back using an earlier verified secure workflow run or a separately approved corrective build. Reapply the file and credential checks, and verify the same URL, Service Worker scope and anonymous exclusion of internal files.

Exclude the legacy branch-root build from rollback because it served internal source. A workflow-only correction can keep Rev.454. If a later runtime release must be rolled back, use a separately approved forward revision built from the known-good runtime so installed browsers can receive it through the existing update protocol.
