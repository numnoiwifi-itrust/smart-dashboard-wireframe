# Dash X AI Gateway (Rev.415)

Reference backend for a single private user. Not a deployed service or production multi-user authentication solution. Use Node.js 22+ on a server you control, behind an HTTPS reverse proxy at `/ai`. Keep the Node port bound to loopback. Configure these environment variables securely on that server (not in this repository or client):

- `DASHX_ALLOWED_ORIGIN`: `https://numnoiwifi-itrust.github.io` (or exact origin of your deployment, no path or trailing slash).
- `DASHX_ACCESS_TOKEN`: a strong random secret, at least 32 characters. Generate one locally and deliver only to the authorized user.
- `OPENAI_API_KEY`, `OPENAI_MODEL`: your OpenAI API project key and enabled model ID.
- `GEMINI_API_KEY`, `GEMINI_MODEL`: your Gemini API key and enabled model ID (without `models/`).
- `PORT`: optional, defaults to 8787.

Start with `node ai-gateway/server.mjs`. Configure the HTTPS proxy, then in Dash X Settings > Assistant enter the HTTPS `/ai` URL and the gateway token. The token is kept in page memory only and must be re-entered after reload. Connect invokes a real provider request and may incur charges. Enable vehicle data and voice separately. The assistant sends only a summary of available real vehicle measurements when authorized; GPS coordinates, plate, and login identity are not included. Browser speech recognition may itself use the browser vendor's online service. Use while parked. No vehicle commands are supported.

A ChatGPT Plus subscription is not automatically an OpenAI API subscription; this reference uses API billing, not consumer account login. Gemini API usage likewise requires its own supported key and project. A participating-app account integration would be a separate project. Before distributing publicly, add per-user authentication, quotas, auditing, privacy controls and operational security; do not distribute a shared access token or embed provider keys. Configure API project budgets and limits independently. The gateway is not deployed or tested against live paid providers by this patch.
