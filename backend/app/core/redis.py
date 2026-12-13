"""Client Redis partagé et limitation de débit (fenêtre fixe)."""

from redis.asyncio import Redis

from app.core.config import get_settings
from app.core.errors import TooManyRequests

_redis: Redis | None = None


def get_redis() -> Redis:
    global _redis
    if _redis is None:
        _redis = Redis.from_url(get_settings().redis_url, decode_responses=True)
    return _redis


async def hit(key: str, *, limit: int, window_seconds: int) -> int:
    """Incrémente un compteur ; lève TooManyRequests au-delà de `limit` dans la fenêtre."""
    r = get_redis()
    full_key = f"rl:{key}"
    async with r.pipeline(transaction=True) as pipe:
        pipe.incr(full_key)
        pipe.expire(full_key, window_seconds, nx=True)
        count, _ = await pipe.execute()
    if count > limit:
        ttl = await r.ttl(full_key)
        raise TooManyRequests(
            "Trop de tentatives. Réessayez plus tard.", extra={"retry_after": max(ttl, 1)}
        )
    return count


async def check(key: str, *, limit: int) -> None:
    """Refuse si le compteur a déjà atteint la limite, sans l'incrémenter."""
    r = get_redis()
    count = int(await r.get(f"rl:{key}") or 0)
    if count >= limit:
        ttl = await r.ttl(f"rl:{key}")
        raise TooManyRequests(
            "Trop de tentatives. Réessayez plus tard.", extra={"retry_after": max(ttl, 1)}
        )


async def reset(key: str) -> None:
    await get_redis().delete(f"rl:{key}")
