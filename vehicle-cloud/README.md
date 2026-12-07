# Dash X Vehicle Cloud — Phase 1 pilot

Read-only, single owner, Thailand. Experimental unofficial gac-connect 0.5.0; verify GAC terms and authorization before use. No production or multi-user support. Sign-in can temporarily sign the official app out. Never commit a phone number, OTP, Firebase service credential, VIN or GAC session.

1. On a trusted private server with Python 3.11+, install requirements. Set umask 077; use a dedicated OS account and a private persistent directory.
2. Run `gac login --region TH --mobile YOUR_NUMBER` locally, complete the slide puzzle yourself and enter your SMS code there. Stop if GAC rejects authentication; do not bypass verification.
3. Run `gac vehicles` to identify your own VIN. Set GAC_VIN, GAC_SESSION_FILE (absolute path to the CLI session file), DASHX_OWNER_UID (Firebase UID), and Firebase Application Default Credentials privately. Keep the session file outside the repository, restricted to the service account. Do not share one session among clients.
4. Run `uvicorn app:app --host 127.0.0.1 --port 8080` behind HTTPS with a trusted reverse proxy. Do not expose raw HTTP. Use one worker. Configure the front end's DASHX_VEHICLE_CLOUD_URL only after deployment and testing; no endpoint is configured by default. The server verifies Firebase ID tokens and restricts access to one UID.
5. Test missing token (401), unrelated UID (403), missing session (503), and a successful read against your own parked car. Check actual freshness and units against official app. No background polling or vehicle commands. Do not feed the dashboard automatically until verified.
6. Stop service and remove local session file to disconnect the pilot; signing out of Dash X alone does not revoke GAC session. Full revoke, multi-user storage and hosted login UI are future work.

This source has not been deployed or tested against a live GAC account. GAC documentation reference: https://pypi.org/project/gac-connect/0.5.0/ .

## Rev.423 pilot UI
The connect button checks Google sign-in and backend readiness; it does not request an OTP or establish a new GAC session by itself. Run the CLI login on the private server, then configure the trusted HTTPS endpoint in the application source before publishing. Never configure it from user input. Clear screen does not revoke GAC authorization. The response distinguishes the vehicle report time from the server fetch time. Do not treat a cached vehicle report as live telemetry.
