"""Single-owner GAC read-only pilot. No vehicle commands or web OTP endpoints."""
import os, time, asyncio, math
from telemetry import normalize
from pathlib import Path
import aiohttp
import firebase_admin
from firebase_admin import auth
from fastapi import FastAPI, Header, HTTPException, Response
from fastapi.middleware.cors import CORSMiddleware
from gac_connect import GacClient
from gac_connect.session import FileStore

firebase_admin.initialize_app(options={"projectId": "dash-x-516908"})
OWNER = os.environ["DASHX_OWNER_UID"]
PROVIDER = os.environ.get("DASHX_GAC_PROVIDER", "disabled")
if PROVIDER not in ("disabled", "authorized", "legacy-pilot"):
    raise RuntimeError("Unknown provider")
SESSION = Path(os.environ["GAC_SESSION_FILE"]).expanduser() if PROVIDER == "legacy-pilot" else None
VIN = os.environ.get("GAC_VIN")
if PROVIDER != "disabled" and not VIN:
    raise RuntimeError("Vehicle configuration required")
app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
app.add_middleware(CORSMiddleware, allow_origins=["https://numnoiwifi-itrust.github.io"], allow_methods=["GET"], allow_headers=["Authorization"])
lock = asyncio.Lock()
cached = None
last_attempt = float("-inf")

def authorize(authorization):
    if not authorization.startswith("Bearer "):
        raise HTTPException(401, "Authentication required")
    try:
        claims = auth.verify_id_token(authorization[7:], check_revoked=True)
    except Exception:
        raise HTTPException(401, "Invalid identity")
    if claims.get("uid") != OWNER:
        raise HTTPException(403, "Not authorized")

def reading(value, low, high):
    return value if type(value) in (int, float) and math.isfinite(value) and low <= value <= high else None

@app.get("/v1/vehicle/status")
async def status(response: Response, authorization: str = Header(default="")):
    global cached, last_attempt
    await asyncio.to_thread(authorize, authorization)
    response.headers["Cache-Control"] = "no-store"
    if PROVIDER == "disabled":
        raise HTTPException(503, "Provider not configured")
    async with lock:
        now = time.monotonic()
        if now - last_attempt < 60:
            if cached is not None:
                return cached
            raise HTTPException(429, "Wait before retrying")
        last_attempt = now
        cached = None
        try:
            if PROVIDER == "authorized":
                # Private, owner-authorized adapter; no embedded app keys or authentication emulation.
                from dashx_authorized_provider import read_vehicle
                raw = await asyncio.wait_for(read_vehicle(VIN), timeout=35)
                cached = normalize(raw, int(time.time()*1000))
                return cached
            if not SESSION.is_file():
                raise RuntimeError("No session")
            async with aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=20)) as http:
                client = GacClient("TH", http, FileStore(str(SESSION)))
                await client.load()
                vehicles = await client.list_vehicles()
                vehicle = next((item for item in vehicles if item.vin == VIN), None)
                if vehicle is None:
                    raise RuntimeError("Vehicle not linked")
                v = await client.get_status(VIN)
                cached = {"source":"gac-cloud","model":str(vehicle.model or "")[:80],"fetched_ms":int(time.time()*1000),"soc":reading(v.soc,0,100),"range_km":reading(v.range_km,0,3000),"odometer_km":reading(v.odometer_km,0,10000000),"charging":v.charging if isinstance(v.charging,bool) else None,"updated_ms":reading(v.updated_ms,0,9999999999999)}
                cached = normalize(cached, int(time.time()*1000))
                return cached
        except Exception:
            raise HTTPException(503, "Vehicle data unavailable")
