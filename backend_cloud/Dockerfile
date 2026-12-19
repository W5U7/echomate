FROM python:3.12-slim

COPY --from=ghcr.io/astral-sh/uv:0.9.8 /uv /uvx /usr/local/bin/

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    UV_COMPILE_BYTECODE=1 \
    UV_LINK_MODE=copy

WORKDIR /app

COPY pyproject.toml uv.lock ./
RUN uv sync --locked --no-dev --no-install-project

COPY alembic.ini main.py ./
COPY alembic ./alembic
COPY app ./app

RUN groupadd --gid 10001 echomate \
    && useradd --uid 10001 --gid 10001 --create-home --shell /usr/sbin/nologin echomate \
    && mkdir -p /app/uploads \
    && chown -R echomate:echomate /app

USER echomate

EXPOSE 8000

CMD ["uv", "run", "--no-sync", "uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8000"]
