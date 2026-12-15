from __future__ import annotations

from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.lorebook import LorebookEntry


class LorebookRepository:
    """封装 lorebook 条目的数据库读写。"""

    async def list_enabled_entries(
        self,
        db: AsyncSession,
        *,
        character_id: int,
        limit: int = 100,
    ) -> list[LorebookEntry]:
        """查询指定角色下启用的 lorebook 条目。"""
        stmt = (
            select(LorebookEntry)
            .where(
                LorebookEntry.character_id == character_id,
                LorebookEntry.enabled.is_(True),
            )
            .order_by(LorebookEntry.priority.desc(), LorebookEntry.updated_at.desc(), LorebookEntry.id.desc())
            .limit(self._safe_limit(limit))
        )
        result = await db.execute(stmt)
        return list(result.scalars().all())

    async def list_entries(
        self,
        db: AsyncSession,
        *,
        character_id: int,
        limit: int = 100,
    ) -> list[LorebookEntry]:
        """查询指定角色下的全部 lorebook 条目。"""
        stmt = (
            select(LorebookEntry)
            .where(LorebookEntry.character_id == character_id)
            .order_by(LorebookEntry.priority.desc(), LorebookEntry.updated_at.desc(), LorebookEntry.id.desc())
            .limit(self._safe_limit(limit))
        )
        result = await db.execute(stmt)
        return list(result.scalars().all())

    async def create_entry(
        self,
        db: AsyncSession,
        *,
        character_id: int,
        title: str,
        content: str,
        trigger_type: str,
        keys: list[str],
        regex_pattern: str | None,
        priority: int,
        token_budget: int,
        enabled: bool,
    ) -> LorebookEntry:
        """创建一条 lorebook 条目。"""
        row = LorebookEntry(
            character_id=character_id,
            title=title,
            content=content,
            trigger_type=trigger_type,
            trigger_keys=keys,
            regex_pattern=regex_pattern,
            priority=priority,
            token_budget=token_budget,
            enabled=enabled,
        )
        db.add(row)
        await db.flush()
        return row

    async def get_entry_by_id(
        self,
        db: AsyncSession,
        *,
        entry_id: int,
    ) -> LorebookEntry | None:
        """按主键查询 lorebook 条目。"""
        stmt = select(LorebookEntry).where(LorebookEntry.id == entry_id).limit(1)
        result = await db.execute(stmt)
        return result.scalars().first()

    async def update_entry(
        self,
        db: AsyncSession,
        *,
        entry: LorebookEntry,
        values: dict[str, object],
    ) -> LorebookEntry:
        """按已校验字段更新 lorebook 条目。"""
        for key, value in values.items():
            if key == "keys":
                entry.trigger_keys = list(value) if isinstance(value, list) else []
                continue
            setattr(entry, key, value)
        await db.flush()
        return entry

    async def delete_entry(
        self,
        db: AsyncSession,
        *,
        entry_id: int,
    ) -> int:
        """删除 lorebook 条目并返回受影响行数。"""
        result = await db.execute(delete(LorebookEntry).where(LorebookEntry.id == entry_id))
        return int(result.rowcount or 0)

    @staticmethod
    def _safe_limit(value: int) -> int:
        """限制 lorebook 查询条数。"""
        return min(max(1, int(value)), 200)
