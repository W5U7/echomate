"""校验 FastAPI OpenAPI 路由注册与契约基础完整性。"""

from __future__ import annotations

from fastapi.routing import APIRoute

from main import app


HTTP_METHODS = frozenset(("delete", "get", "patch", "post", "put"))
REQUIRED_CORE_OPERATIONS = {
    ("GET", "/api/system/ready"),
    ("POST", "/api/auth/login"),
    ("POST", "/api/auth/refresh"),
    ("GET", "/api/me"),
    ("GET", "/api/characters"),
    ("GET", "/api/aichat/events/stream"),
    ("POST", "/api/aichat/conversations/by-character/{character_id}/messages"),
    ("GET", "/api/aichat/conversations/by-character/{character_id}/messages"),
}


def test_openapi_schema_generates_without_duplicate_operations() -> None:
    schema = app.openapi()
    assert isinstance(schema.get("paths"), dict)
    assert schema["paths"]

    registered_routes = [
        (method, route.path)
        for route in app.routes
        if isinstance(route, APIRoute)
        for method in sorted(route.methods or ())
        if method.lower() in HTTP_METHODS
    ]
    assert len(registered_routes) == len(set(registered_routes))


def test_openapi_exposes_core_application_routes() -> None:
    schema = app.openapi()
    actual_operations = {
        (method.upper(), path)
        for path, path_item in schema["paths"].items()
        for method in path_item
        if method in HTTP_METHODS
    }

    assert REQUIRED_CORE_OPERATIONS <= actual_operations
