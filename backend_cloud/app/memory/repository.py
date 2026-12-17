from __future__ import annotations

from datetime import datetime, timezone

from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.memory.idempotency import build_memory_capture_key
from app.models.enums import MemoryRecordStatus
from app.models.memory import ConversationSummary, ExplicitNote, RelationshipEvent, UserProfileFact


class MemoryRepository:
    """封装角色长期记忆、关系事件、摘要和显式笔记的数据访问。"""

    async def create_user_profile_fact(
        self,
        db: AsyncSession,
        *,
        user_id: int,
        character_id: int,
        fact_type: str,
        content: str,
        normalized_value: str | None = None,
        source_message_ids: list[int] | None = None,
        capture_key: str | None = None,
        confidence: int = 60,
        salience: int = 50,
        status: MemoryRecordStatus = MemoryRecordStatus.CANDIDATE,
        expires_at: datetime | None = None,
    ) -> UserProfileFact:
        """创建用户画像事实，并生成或复用捕获幂等键。"""
        character_id = self._require_character_id(character_id)
        source_message_ids = source_message_ids or []
        row = UserProfileFact(
            user_id=user_id,
            character_id=character_id,
            fact_type=fact_type,
            capture_key=capture_key
            or build_memory_capture_key(
                memory_kind="user_profile_fact",
                user_id=user_id,
                character_id=character_id,
                memory_type=fact_type,
                content=content,
                source_message_ids=source_message_ids,
            ),
            content=content,
            normalized_value=normalized_value,
            source_message_ids=source_message_ids,
            confidence=self._require_score(confidence, "confidence"),
            salience=self._require_score(salience, "salience"),
            status=status,
            expires_at=expires_at,
        )
        db.add(row)
        await db.flush()
        return row

    async def insert_user_profile_fact_on_conflict_do_nothing(
        self,
        db: AsyncSession,
        *,
        user_id: int,
        character_id: int,
        fact_type: str,
        content: str,
        normalized_value: str | None = None,
        source_message_ids: list[int] | None = None,
        capture_key: str | None = None,
        confidence: int = 60,
        salience: int = 50,
        status: MemoryRecordStatus = MemoryRecordStatus.CANDIDATE,
        expires_at: datetime | None = None,
    ) -> UserProfileFact | None:
        """幂等写入用户画像事实；遇到 capture_key 并发冲突时静默跳过并返回 None。"""
        character_id = self._require_character_id(character_id)
        source_message_ids = source_message_ids or []
        effective_capture_key = capture_key or build_memory_capture_key(
            memory_kind="user_profile_fact",
            user_id=user_id,
            character_id=character_id,
            memory_type=fact_type,
            content=content,
            source_message_ids=source_message_ids,
        )
        stmt = (
            pg_insert(UserProfileFact)
            .values(
                user_id=user_id,
                character_id=character_id,
                fact_type=fact_type,
                capture_key=effective_capture_key,
                content=content,
                normalized_value=normalized_value,
                source_message_ids=source_message_ids,
                confidence=self._require_score(confidence, "confidence"),
                salience=self._require_score(salience, "salience"),
                status=status,
                expires_at=expires_at,
            )
            .on_conflict_do_nothing(index_elements=["capture_key"])
            .returning(UserProfileFact)
        )
        result = await db.execute(stmt)
        return result.scalars().first()

    async def get_user_profile_fact_by_capture_key(
        self,
        db: AsyncSession,
        *,
        capture_key: str,
    ) -> UserProfileFact | None:
        """按捕获幂等键查询用户画像事实。"""
        stmt = select(UserProfileFact).where(UserProfileFact.capture_key == capture_key).limit(1)
        result = await db.execute(stmt)
        return result.scalars().first()

    async def list_active_user_profile_facts(
        self,
        db: AsyncSession,
        *,
        user_id: int,
        character_id: int,
        limit: int = 50,
    ) -> list[UserProfileFact]:
        """查询指定角色下已生效的用户画像事实。"""
        return await self.list_user_profile_facts_by_status(
            db,
            user_id=user_id,
            character_id=character_id,
            status=MemoryRecordStatus.ACTIVE,
            limit=limit,
        )

    async def list_user_profile_facts_by_status(
        self,
        db: AsyncSession,
        *,
        user_id: int,
        character_id: int,
        status: MemoryRecordStatus,
        limit: int = 50,
    ) -> list[UserProfileFact]:
        """按状态查询用户画像事实，并按重要性和更新时间排序。"""
        character_id = self._require_character_id(character_id)
        stmt = (
            select(UserProfileFact)
            .where(
                UserProfileFact.user_id == user_id,
                UserProfileFact.status == status,
                UserProfileFact.character_id == character_id,
            )
            .order_by(UserProfileFact.salience.desc(), UserProfileFact.updated_at.desc())
            .limit(self._safe_limit(limit))
        )
        result = await db.execute(stmt)
        return list(result.scalars().all())

    async def get_user_profile_fact_by_id(
        self,
        db: AsyncSession,
        *,
        fact_id: int,
    ) -> UserProfileFact | None:
        """按主键查询单条用户画像事实。"""
        stmt = select(UserProfileFact).where(UserProfileFact.id == fact_id).limit(1)
        result = await db.execute(stmt)
        return result.scalars().first()

    async def create_relationship_event(
        self,
        db: AsyncSession,
        *,
        user_id: int,
        character_id: int,
        event_type: str,
        content: str,
        conversation_id: int | None = None,
        event_date: datetime | None = None,
        source_message_ids: list[int] | None = None,
        capture_key: str | None = None,
        confidence: int = 60,
        salience: int = 50,
        status: MemoryRecordStatus = MemoryRecordStatus.CANDIDATE,
        title: str | None = None,
    ) -> RelationshipEvent:
        """创建关系事件，并记录来源会话和幂等键。"""
        character_id = self._require_character_id(character_id)
        source_message_ids = source_message_ids or []
        row = RelationshipEvent(
            user_id=user_id,
            character_id=character_id,
            conversation_id=conversation_id,
            event_type=event_type,
            capture_key=capture_key
            or build_memory_capture_key(
                memory_kind="relationship_event",
                user_id=user_id,
                character_id=character_id,
                conversation_id=conversation_id,
                memory_type=event_type,
                content=content,
                source_message_ids=source_message_ids,
            ),
            content=content,
            title=title,
            event_date=event_date or datetime.now(timezone.utc),
            source_message_ids=source_message_ids,
            confidence=self._require_score(confidence, "confidence"),
            salience=self._require_score(salience, "salience"),
            status=status,
        )
        db.add(row)
        await db.flush()
        return row

    async def insert_relationship_event_on_conflict_do_nothing(
        self,
        db: AsyncSession,
        *,
        user_id: int,
        character_id: int,
        event_type: str,
        content: str,
        conversation_id: int | None = None,
        event_date: datetime | None = None,
        source_message_ids: list[int] | None = None,
        capture_key: str | None = None,
        confidence: int = 60,
        salience: int = 50,
        status: MemoryRecordStatus = MemoryRecordStatus.CANDIDATE,
        title: str | None = None,
    ) -> RelationshipEvent | None:
        """幂等写入关系事件；遇到 capture_key 并发冲突时静默跳过并返回 None。"""
        character_id = self._require_character_id(character_id)
        source_message_ids = source_message_ids or []
        effective_capture_key = capture_key or build_memory_capture_key(
            memory_kind="relationship_event",
            user_id=user_id,
            character_id=character_id,
            conversation_id=conversation_id,
            memory_type=event_type,
            content=content,
            source_message_ids=source_message_ids,
        )
        stmt = (
            pg_insert(RelationshipEvent)
            .values(
                user_id=user_id,
                character_id=character_id,
                conversation_id=conversation_id,
                event_type=event_type,
                capture_key=effective_capture_key,
                content=content,
                title=title,
                event_date=event_date or datetime.now(timezone.utc),
                source_message_ids=source_message_ids,
                confidence=self._require_score(confidence, "confidence"),
                salience=self._require_score(salience, "salience"),
                status=status,
            )
            .on_conflict_do_nothing(index_elements=["capture_key"])
            .returning(RelationshipEvent)
        )
        result = await db.execute(stmt)
        return result.scalars().first()

    async def get_relationship_event_by_capture_key(
        self,
        db: AsyncSession,
        *,
        capture_key: str,
    ) -> RelationshipEvent | None:
        """按捕获幂等键查询关系事件。"""
        stmt = select(RelationshipEvent).where(RelationshipEvent.capture_key == capture_key).limit(1)
        result = await db.execute(stmt)
        return result.scalars().first()

    async def list_active_relationship_events(
        self,
        db: AsyncSession,
        *,
        user_id: int,
        character_id: int,
        limit: int = 50,
    ) -> list[RelationshipEvent]:
        """查询指定角色下已生效的关系事件。"""
        return await self.list_relationship_events_by_status(
            db,
            user_id=user_id,
            character_id=character_id,
            status=MemoryRecordStatus.ACTIVE,
            limit=limit,
        )

    async def list_relationship_events_by_status(
        self,
        db: AsyncSession,
        *,
        user_id: int,
        character_id: int,
        status: MemoryRecordStatus,
        limit: int = 50,
    ) -> list[RelationshipEvent]:
        """按状态查询关系事件，并按重要性和事件时间排序。"""
        character_id = self._require_character_id(character_id)
        stmt = (
            select(RelationshipEvent)
            .where(
                RelationshipEvent.user_id == user_id,
                RelationshipEvent.character_id == character_id,
                RelationshipEvent.status == status,
            )
            .order_by(RelationshipEvent.salience.desc(), RelationshipEvent.event_date.desc())
            .limit(self._safe_limit(limit))
        )
        result = await db.execute(stmt)
        return list(result.scalars().all())

    async def get_relationship_event_by_id(
        self,
        db: AsyncSession,
        *,
        event_id: int,
    ) -> RelationshipEvent | None:
        """按主键查询单条关系事件。"""
        stmt = select(RelationshipEvent).where(RelationshipEvent.id == event_id).limit(1)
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
        open_threads: list[dict[str, object]] | None = None,
        last_message_id: int | None = None,
        covered_message_ids: list[int] | None = None,
        token_estimate: int = 0,
    ) -> ConversationSummary:
        """创建或更新会话摘要记录，用于运行时上下文压缩结果复用。"""
        character_id = self._require_character_id(character_id)
        existing = await self.get_conversation_summary(db, conversation_id=conversation_id)
        if existing is None:
            existing = ConversationSummary(
                conversation_id=conversation_id,
                user_id=user_id,
                character_id=character_id,
                summary_text=summary_text,
                summary_json=summary_json,
                open_threads=open_threads or [],
                last_message_id=last_message_id,
                covered_message_ids=covered_message_ids or [],
                token_estimate=max(0, int(token_estimate)),
            )
            db.add(existing)
        else:
            existing.summary_text = summary_text
            existing.summary_json = summary_json
            existing.open_threads = open_threads or []
            existing.last_message_id = last_message_id
            existing.covered_message_ids = covered_message_ids or []
            existing.token_estimate = max(0, int(token_estimate))
        await db.flush()
        return existing

    async def get_conversation_summary(
        self,
        db: AsyncSession,
        *,
        conversation_id: int,
    ) -> ConversationSummary | None:
        """按会话查询当前摘要记录。"""
        stmt = select(ConversationSummary).where(ConversationSummary.conversation_id == conversation_id).limit(1)
        result = await db.execute(stmt)
        return result.scalars().first()

    async def create_explicit_note(
        self,
        db: AsyncSession,
        *,
        user_id: int,
        character_id: int,
        content: str,
        note_type: str,
        conversation_id: int | None = None,
        source_message_id: int | None = None,
        capture_key: str | None = None,
        status: MemoryRecordStatus = MemoryRecordStatus.CANDIDATE,
    ) -> ExplicitNote:
        """创建显式笔记，并关联来源消息和捕获幂等键。"""
        character_id = self._require_character_id(character_id)
        source_message_ids = [source_message_id] if source_message_id is not None else []
        row = ExplicitNote(
            user_id=user_id,
            character_id=character_id,
            conversation_id=conversation_id,
            content=content,
            note_type=note_type,
            capture_key=capture_key
            or build_memory_capture_key(
                memory_kind="explicit_note",
                user_id=user_id,
                character_id=character_id,
                conversation_id=conversation_id,
                memory_type=note_type,
                content=content,
                source_message_ids=source_message_ids,
            ),
            source_message_id=source_message_id,
            status=status,
        )
        db.add(row)
        await db.flush()
        return row

    async def insert_explicit_note_on_conflict_do_nothing(
        self,
        db: AsyncSession,
        *,
        user_id: int,
        character_id: int,
        content: str,
        note_type: str,
        conversation_id: int | None = None,
        source_message_id: int | None = None,
        capture_key: str | None = None,
        status: MemoryRecordStatus = MemoryRecordStatus.CANDIDATE,
    ) -> ExplicitNote | None:
        """幂等写入显式笔记；遇到 capture_key 并发冲突时静默跳过并返回 None。"""
        character_id = self._require_character_id(character_id)
        source_message_ids = [source_message_id] if source_message_id is not None else []
        effective_capture_key = capture_key or build_memory_capture_key(
            memory_kind="explicit_note",
            user_id=user_id,
            character_id=character_id,
            conversation_id=conversation_id,
            memory_type=note_type,
            content=content,
            source_message_ids=source_message_ids,
        )
        stmt = (
            pg_insert(ExplicitNote)
            .values(
                user_id=user_id,
                character_id=character_id,
                conversation_id=conversation_id,
                content=content,
                note_type=note_type,
                capture_key=effective_capture_key,
                source_message_id=source_message_id,
                status=status,
            )
            .on_conflict_do_nothing(index_elements=["capture_key"])
            .returning(ExplicitNote)
        )
        result = await db.execute(stmt)
        return result.scalars().first()

    async def get_explicit_note_by_capture_key(
        self,
        db: AsyncSession,
        *,
        capture_key: str,
    ) -> ExplicitNote | None:
        """按捕获幂等键查询显式笔记。"""
        stmt = select(ExplicitNote).where(ExplicitNote.capture_key == capture_key).limit(1)
        result = await db.execute(stmt)
        return result.scalars().first()

    async def list_active_explicit_notes(
        self,
        db: AsyncSession,
        *,
        user_id: int,
        character_id: int,
        limit: int = 50,
    ) -> list[ExplicitNote]:
        """查询指定角色下已生效的显式笔记。"""
        return await self.list_explicit_notes_by_status(
            db,
            user_id=user_id,
            character_id=character_id,
            status=MemoryRecordStatus.ACTIVE,
            limit=limit,
        )

    async def list_explicit_notes_by_status(
        self,
        db: AsyncSession,
        *,
        user_id: int,
        character_id: int,
        status: MemoryRecordStatus,
        limit: int = 50,
    ) -> list[ExplicitNote]:
        """按状态查询显式笔记，并按更新时间排序。"""
        character_id = self._require_character_id(character_id)
        stmt = (
            select(ExplicitNote)
            .where(
                ExplicitNote.user_id == user_id,
                ExplicitNote.status == status,
                ExplicitNote.character_id == character_id,
            )
            .order_by(ExplicitNote.updated_at.desc())
            .limit(self._safe_limit(limit))
        )
        result = await db.execute(stmt)
        return list(result.scalars().all())

    async def get_explicit_note_by_id(
        self,
        db: AsyncSession,
        *,
        note_id: int,
    ) -> ExplicitNote | None:
        """按主键查询单条显式笔记。"""
        stmt = select(ExplicitNote).where(ExplicitNote.id == note_id).limit(1)
        result = await db.execute(stmt)
        return result.scalars().first()

    async def set_user_profile_fact_status(
        self,
        db: AsyncSession,
        *,
        fact: UserProfileFact,
        status: MemoryRecordStatus,
    ) -> UserProfileFact:
        """更新用户画像事实的审核状态。"""
        fact.status = status
        await db.flush()
        return fact

    async def update_user_profile_fact(
        self,
        db: AsyncSession,
        *,
        fact: UserProfileFact,
        updates: dict[str, object],
    ) -> UserProfileFact:
        """编辑用户画像事实的可编辑字段。"""
        for field in ("fact_type", "content", "normalized_value"):
            if field in updates:
                setattr(fact, field, updates[field])
        await db.flush()
        return fact

    async def delete_user_profile_fact(
        self,
        db: AsyncSession,
        *,
        fact: UserProfileFact,
    ) -> None:
        """永久删除用户画像事实。"""
        await db.delete(fact)
        await db.flush()

    async def set_relationship_event_status(
        self,
        db: AsyncSession,
        *,
        event: RelationshipEvent,
        status: MemoryRecordStatus,
        confirmed: bool | None = None,
        confirmed_at: datetime | None = None,
    ) -> RelationshipEvent:
        """更新关系事件的审核状态与可选确认元信息。"""
        event.status = status
        if confirmed is not None:
            event.confirmed = confirmed
        if confirmed_at is not None:
            event.confirmed_at = confirmed_at
        await db.flush()
        return event

    async def update_relationship_event(
        self,
        db: AsyncSession,
        *,
        event: RelationshipEvent,
        updates: dict[str, object],
    ) -> RelationshipEvent:
        """编辑关系事件的标题、内容与元信息；人工修改内容或标题时自动锁定防覆写。"""
        edited_by_user = False
        for field in ("title", "content", "impact_scope", "topic_tags"):
            if field in updates:
                setattr(event, field, updates[field])
                if field in {"title", "content"}:
                    edited_by_user = True
        if edited_by_user and hasattr(event, "locked_by_user"):
            event.locked_by_user = True
        await db.flush()
        return event

    async def replace_relationship_event_digest(
        self,
        db: AsyncSession,
        *,
        event: RelationshipEvent,
        content: str,
        title: str | None,
        confidence: int,
        salience: int,
        merge_count: int | None = None,
    ) -> RelationshipEvent:
        """用合并后的每日纪要更新未被用户锁定的关系事件。"""
        event.content = content
        event.title = title
        event.confidence = self._require_score(confidence, "confidence")
        event.salience = self._require_score(salience, "salience")
        if merge_count is not None and hasattr(event, "merge_count"):
            event.merge_count = max(1, int(merge_count))
        await db.flush()
        return event

    async def delete_relationship_event(
        self,
        db: AsyncSession,
        *,
        event: RelationshipEvent,
    ) -> None:
        """永久删除关系事件。"""
        await db.delete(event)
        await db.flush()

    async def set_explicit_note_status(
        self,
        db: AsyncSession,
        *,
        note: ExplicitNote,
        status: MemoryRecordStatus,
    ) -> ExplicitNote:
        """更新显式笔记的审核状态。"""
        note.status = status
        await db.flush()
        return note

    async def update_explicit_note(
        self,
        db: AsyncSession,
        *,
        note: ExplicitNote,
        updates: dict[str, object],
    ) -> ExplicitNote:
        """编辑显式笔记的可编辑字段。"""
        for field in ("note_type", "content"):
            if field in updates:
                setattr(note, field, updates[field])
        await db.flush()
        return note

    async def delete_explicit_note(
        self,
        db: AsyncSession,
        *,
        note: ExplicitNote,
    ) -> None:
        """永久删除显式笔记。"""
        await db.delete(note)
        await db.flush()

    @staticmethod
    def _require_score(value: int, field_name: str) -> int:
        """校验记忆置信度和重要性分数的闭区间范围。"""
        if isinstance(value, bool) or not isinstance(value, int) or not 0 <= value <= 100:
            raise ValueError(f"{field_name} must be an integer between 0 and 100")
        return value

    @staticmethod
    def _safe_limit(value: int) -> int:
        """限制记忆查询条数，避免单次读取过多数据。"""
        return min(max(1, int(value)), 200)

    @staticmethod
    def _require_character_id(value: int) -> int:
        """校验角色记忆必须绑定明确的角色 ID。"""
        if value is None:
            raise ValueError("character_id is required for character memory")
        return int(value)
