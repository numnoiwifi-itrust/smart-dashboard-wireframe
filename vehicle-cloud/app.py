"""Production read-only Vehicle Cloud API for the Dash X Wireframe."""

import asyncio
from collections.abc import Callable, Mapping
from functools import partial
import os

import firebase_admin
from fastapi import FastAPI, Header, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from firebase_admin import auth

from providers import GAC_THAILAND, ProviderRegistry, VehicleReader


def create_app(
    owner_uid: str | None,
    verify_token: Callable[[str], Mapping],
    readers: Mapping[str, VehicleReader] | None = None,
) -> FastAPI:
    registry = ProviderRegistry(readers if readers is not None else {})
    api = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
    api.add_middleware(
        CORSMiddleware,
        allow_origins=["https://numnoiwifi-itrust.github.io"],
        allow_methods=["GET"],
        allow_headers=["Authorization"],
    )

    @api.middleware("http")
    async def prevent_caching(request, call_next):
        response = await call_next(request)
        response.headers["Cache-Control"] = "no-store"
        return response

    def authorize(authorization: str) -> None:
        scheme, _, token = authorization.partition(" ")
        if scheme.lower() != "bearer" or not token or len(token) > 8192:
            raise HTTPException(401, "Authentication required", {"WWW-Authenticate": "Bearer"})
        if not owner_uid:
            raise HTTPException(503, "Vehicle Cloud unavailable")
        try:
            claims = verify_token(token)
            uid = claims.get("uid")
        except Exception:
            raise HTTPException(401, "Invalid identity", {"WWW-Authenticate": "Bearer"}) from None
        if uid != owner_uid:
            raise HTTPException(403, "Not authorized")

    @api.get("/v1/vehicle/status")
    async def status(provider: str = GAC_THAILAND, authorization: str = Header(default="")):
        await asyncio.to_thread(authorize, authorization)
        return await registry.read(provider)

    return api


if os.environ.get("FIREBASE_AUTH_EMULATOR_HOST"):
    raise RuntimeError("Firebase Auth Emulator is disabled in the production backend")

firebase_app = firebase_admin.initialize_app(options={"projectId": "dash-x-516908"})
app = create_app(
    os.environ.get("DASHX_OWNER_UID"),
    partial(auth.verify_id_token, app=firebase_app, check_revoked=True),
)
