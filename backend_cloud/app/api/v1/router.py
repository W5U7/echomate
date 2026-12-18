from fastapi import APIRouter

from . import (
    avatars,
    characters,
    chat_messages,
    conversations,
    live2d_proactive,
    live2d_proactive_debug,
    llm_settings,
    login,
    lorebook,
    memory,
    runtime_debug,
    screen_observation_debug,
    system,
    usage,
)

api_router = APIRouter()

api_router.include_router(login.router, tags=["Login"])
api_router.include_router(characters.router, tags=["Characters"])
api_router.include_router(conversations.router, tags=["AIChat"])
api_router.include_router(chat_messages.router, tags=["AIChat"])
api_router.include_router(live2d_proactive.router, tags=["AIChat"])
api_router.include_router(memory.router, tags=["Memory"])
api_router.include_router(lorebook.router, tags=["Lorebook"])
api_router.include_router(llm_settings.router, tags=["Settings"])
api_router.include_router(usage.router, tags=["Usage"])
api_router.include_router(runtime_debug.router, prefix="/debug", tags=["Debug"])
api_router.include_router(screen_observation_debug.router, prefix="/debug", tags=["Debug"])
api_router.include_router(live2d_proactive_debug.router, prefix="/debug", tags=["Debug"])
api_router.include_router(avatars.router, tags=["Avatars"])
api_router.include_router(system.router, tags=["System"])
