# Dash X Vehicle Cloud

Rev.425 provides the read-only backend contract for the Dash X Wireframe. It uses the existing Firebase project to verify ID tokens, checks revocation, and limits access to one configured owner. The Wireframe endpoint and display behavior are preserved.

The production entry point starts with an empty provider registry. GAC Thailand is disabled in code, including when its provider key is registered. The prior pilot credential and provider settings no longer activate it. The backend has no account login routes or provider session store. The office test harness and its state live separately from this repository.

## Local service

Use Python 3.12. Install the pinned, hash-verified requirements from this directory and start a single loopback worker.

```text
python -m pip install --require-hashes -r requirements.txt
python -m unittest discover -v
python -m uvicorn app:app --host 127.0.0.1 --port 8080 --no-access-log
```

Set `DASHX_OWNER_UID` and make the existing Dash X Firebase Application Default Credentials available through the normal host credential mechanism before testing authenticated requests. Keep credentials and provider state outside source control. The backend fails closed when the owner is missing.

## Register a provider

`create_app` accepts a server-side mapping of provider keys to asynchronous, argument-free vehicle readers. Each reader must be bound to the configured owner's authorized vehicle before registration and return a mapping containing verified telemetry units. The request selects a registered provider key. It supplies no vehicle identifier or upstream authentication material. The registry serializes reads per provider and maintains separate in-memory rate-limit and cache state.

The default production app ships without readers. Enable GAC only in a later reviewed change after confirming API authorization, testing with the account owner, and validating telemetry on the vehicle. Use a reviewed HTTPS endpoint before configuring the Wireframe to connect.

- [Wireframe API contract](API-CONTRACT.md)
- [Integration verification](INTEGRATION-TESTS.md)
