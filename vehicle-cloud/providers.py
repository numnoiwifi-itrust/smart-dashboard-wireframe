"""Server-registered, owner-scoped telemetry readers."""

import asyncio
from collections.abc import Awaitable, Callable, Mapping
from dataclasses import dataclass, field
import time

from fastapi import HTTPException

from telemetry import normalize

GAC_THAILAND = "gac-th"
VehicleReader = Callable[[], Awaitable[Mapping]]


@dataclass
class ProviderState:
    read_vehicle: VehicleReader
    lock: asyncio.Lock = field(default_factory=asyncio.Lock)
    cached: dict | None = None
    last_attempt: float = float("-inf")


class ProviderRegistry:
    def __init__(self, readers: Mapping[str, VehicleReader]):
        self.providers = {name: ProviderState(reader) for name, reader in readers.items()}

    async def read(self, provider: str) -> dict:
        # GAC remains disabled even if a reader is registered accidentally.
        if provider == GAC_THAILAND:
            raise HTTPException(503, "Provider not configured")
        state = self.providers.get(provider)
        if state is None:
            raise HTTPException(404, "Provider not found")

        async with state.lock:
            now = time.monotonic()
            if now - state.last_attempt < 60:
                if state.cached is not None:
                    return state.cached
                raise HTTPException(429, "Wait before retrying")
            state.last_attempt = now
            state.cached = None
            try:
                raw = await asyncio.wait_for(state.read_vehicle(), timeout=35)
                state.cached = normalize(raw, int(time.time() * 1000), source=f"{provider}-cloud")
            except Exception:
                raise HTTPException(503, "Vehicle data unavailable") from None
            return state.cached
