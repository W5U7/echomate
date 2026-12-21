from __future__ import annotations

from datetime import datetime, timezone

from sqlalchemy import func, select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.memory.types import MemoryCategory
from app.models.memory import CharacterMemory, ConversationSummary


class MemoryRepository:
    """统一长期记忆表（character_memories）与独立会话摘要表（conversation_summaries）的数据访问层。"""

    async def list_character_memories(
        self,
        db: AsyncSession,
        *,
        user_id: int,
        character_id: int,
        limit: int = 100,
        category: MemoryCategory | None = None,
    ) -> list[CharacterMemory]:
        character_id = self._require_character_id(character_id)
        stmt = select(CharacterMemory).where(
            CharacterMemory.user_id == user_id,
            CharacterMemory.character_id == character_id,
        )
        if category is not None:
            stmt = stmt.where(CharacterMemory.category == category)
        stmt = (
            stmt.order_by(
                CharacterMemory.pinned.desc(),
                CharacterMemory.salience.desc(),
                CharacterMemory.updated_at.desc(),
                CharacterMemory.id.desc(),
            )
            .limit(self._safe_limit(limit))
        )
        result = await db.execute(stmt)
        return list(result.scalars().all())

    async def get_character_memory_by_id(
        self,
        db: AsyncSession,
        *,
        memory_id: int,
    ) -> CharacterMemory | None:
        stmt = select(CharacterMemory).where(CharacterMemory.id == memory_id).limit(1)
        result = await db.execute(stmt)
        return result.scalars().first()

    async def get_character_memory_by_capture_key(
        self,
        db: AsyncSession,
        *,
        capture_key: str,
        for_update: bool = False,
    ) -> CharacterMemory | None:
        stmt = select(CharacterMemory).where(CharacterMemory.capture_key == capture_key).limit(1)
        if for_update:
            stmt = stmt.with_for_update()
        result = await db.execute(stmt)
        return result.scalars().first()

    async def create_character_memory(
        self,
        db: AsyncSession,
        *,
        user_id: int,
        character_id: int,
        category: MemoryCategory,
        content: str,
        conversation_id: int | None = None,
        pinned: bool = False,
        locked_by_user: bool = True,
        salience: int = 75,
        capture_key: str | None = None,
    ) -> CharacterMemory:
        character_id = self._require_character_id(character_id)
        now = datetime.now(timezone.utc)
        record = CharacterMemory(
            user_id=user_id,
            character_id=character_id,
            conversation_id=conversation_id,
            category=category,
            content=content,
            capture_key=capture_key,
            pinned=bool(pinned),
            locked_by_user=bool(locked_by_user),
            salience=self._clamp_score(salience),
            created_at=now,
            updated_at=now,
        )
        db.add(record)
        await db.flush()
        return record

    async def insert_character_memory_on_conflict_do_nothing(
        self,
        db: AsyncSession,
        *,
        user_id: int,
        character_id: int,
        category: MemoryCategory,
        content: str,
        capture_key: str,
        conversation_id: int | None = None,
        pinned: bool = False,
        locked_by_user: bool = False,
        salience: int = 60,
    ) -> CharacterMemory | None:
        character_id = self._require_character_id(character_id)
        stmt = (
            pg_insert(CharacterMemory)
            .values(
                user_id=user_id,
                character_id=character_id,
                conversation_id=conversation_id,
                category=category,
                content=content,
                capture_key=capture_key,
                pinned=bool(pinned),
                locked_by_user=bool(locked_by_user),
                salience=self._clamp_score(salience),
            )
            .on_conflict_do_nothing(constraint="uk_character_memories_capture_key")
            .returning(CharacterMemory)
        )
        result = await db.execute(stmt)
        await db.flush()
        return result.scalars().first()

    async def update_character_memory(
        self,
        db: AsyncSession,
        *,
        memory: CharacterMemory,
        content: str | None = None,
        category: MemoryCategory | None = None,
        pinned: bool | None = None,
        locked_by_user: bool | None = None,
        salience: int | None = None,
    ) -> CharacterMemory:
        if content is not None:
            memory.content = content
        if category is not None:
            memory.category = category
        if pinned is not None:
            memory.pinned = bool(pinned)
        if locked_by_user is not None:
            memory.locked_by_user = bool(locked_by_user)
        if salience is not None:
            memory.salience = self._clamp_score(salience)
        memory.updated_at = datetime.now(timezone.utc)
        await db.flush()
        return memory

    async def delete_character_memory(
        self,
        db: AsyncSession,
        *,
        memory: CharacterMemory,
    ) -> None:
        await db.delete(memory)
        await db.flush()

    async def get_conversation_summary(
        self,
        db: AsyncSession,
        *,
        conversation_id: int,
    ) -> ConversationSummary | None:
        stmt = (
            select(ConversationSummary)
            .where(ConversationSummary.conversation_id == conversation_id)
            .limit(1)
        )
        result = await db.execute(stmt)
        return result.scalars().first()

    async def upsert_conversation_summary(
        self,
        db: AsyncSession,
        *,
        conversation_id: int,
        user_id: int,
        character_id: int,
        summary_text: str,
        summary_json: dict[str, object],
        token_estimate: int = 0,
    ) -> ConversationSummary:
        """原子 upsert 会话摘要（ON CONFLICT DO UPDATE）。"""
        character_id = self._require_character_id(character_id)
        safe_token_estimate = max(0, int(token_estimate))
        insert_stmt = pg_insert(ConversationSummary).values(
            conversation_id=conversation_id,
            user_id=user_id,
            character_id=character_id,
            summary_text=summary_text,
            summary_json=summary_json,
            token_estimate=safe_token_estimate,
        )
        stmt = (
            insert_stmt.on_conflict_do_update(
                constraint="uk_conversation_summaries_conversation_id",
                set_={
                    "summary_text": insert_stmt.excluded.summary_text,
                    "summary_json": insert_stmt.excluded.summary_json,
                    "token_estimate": insert_stmt.excluded.token_estimate,
                    "updated_at": func.now(),
                },
            )
            .returning(ConversationSummary)
            .execution_options(populate_existing=True)
        )
        result = await db.execute(stmt)
        await db.flush()
        row = result.scalars().first()
        if row is not None:
            return row
        return ConversationSummary(
            conversation_id=conversation_id,
            user_id=user_id,
            character_id=character_id,
            summary_text=summary_text,
            summary_json=summary_json,
            token_estimate=safe_token_estimate,
        )

    @staticmethod
    def _require_character_id(character_id: int) -> int:
        if character_id is None:
            raise ValueError("character_id is required for character-scoped memory queries")
        return int(character_id)

    @staticmethod
    def _safe_limit(limit: int) -> int:
        return max(1, min(int(limit), 200))

    @staticmethod
    def _clamp_score(value: int) -> int:
        return max(0, min(100, int(value)))
