---
name: fastapi
description: FastAPI con SQLAlchemy 2.0 async y Pydantic v2 en producción. Usar al tocar APIs Python con FastAPI.
---

# FastAPI, SQLAlchemy 2.0 async y Pydantic v2

Fuente: https://fastapi.tiangolo.com/deployment/

- No bloquees el event loop: asyncpg con create_async_engine y async_sessionmaker(expire_on_commit=False) en rutas async def.
- pool_pre_ping=True, pool_recycle, y que workers × (pool_size + max_overflow) sea menor que max_connections de Postgres.
- Ciclo de vida del pool en un lifespan con @asynccontextmanager (engine.dispose() al apagar) y sesiones con Annotated[AsyncSession, Depends(get_db)].
- Configuración con pydantic-settings (BaseSettings), ConfigDict(from_attributes=True) en schemas, y migraciones con Alembic fuera del arranque.
- Pruebas: ver la sección de pruebas de proyecto-rentacar.
