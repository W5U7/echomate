from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.core.config import settings


engine = create_async_engine(
    settings.DATABASE_URL,
    echo=False,
    pool_size=10,
    max_overflow=20,
    pool_pre_ping=True,
    pool_recycle=1800,
    pool_timeout=30,
    connect_args={"command_timeout": 30},
)
AsyncSessionLocal = async_sessionmaker(engine, expire_on_commit=False, autoflush=False)


async def get_async_db() -> AsyncSession:
    async with AsyncSessionLocal() as session:
        yield session


def import_models() -> None:
    from app.models.auth import User, UserSession
    from app.models.character import Character, CharacterProfile
    from app.models.chat import Conversation, MergeHistory, Message, MessageDeadLetter
    from app.models.debug import LLMRawOutput, PromptAssemblyReportRecord
    from app.models.live2d_proactive_task import Live2DProactiveTask
    from app.models.llm_settings import LLMUsageLedger, UserLLMPreference, UserLLMSlotConfig
    from app.models.lorebook import LorebookEntry
    from app.models.memory import ConversationSummary, ExplicitNote, RelationshipEvent, UserProfileFact
    from app.models.screen_observation_debug import ScreenObservationDebugRecord
