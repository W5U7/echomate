"""Repository 特征测试使用的严格异步 Session 替身。"""

from __future__ import annotations


class FakeAsyncSession:
    def __init__(self, *row_sets: list[object]) -> None:
        self._row_sets = list(row_sets)
        self.execute_count = 0
        self.flush_count = 0
        self.added: list[object] = []
        self.statements: list[object] = []

    def add(self, row: object) -> None:
        self.added.append(row)

    async def execute(self, statement: object) -> FakeResult:
        if self.execute_count >= len(self._row_sets):
            raise AssertionError(f"Unexpected execute call #{self.execute_count + 1}: {statement}")
        rows = self._row_sets[self.execute_count]
        self.execute_count += 1
        self.statements.append(statement)
        return FakeResult(rows)

    async def flush(self) -> None:
        self.flush_count += 1

    async def commit(self) -> None:
        raise AssertionError("Repository must not commit its caller-owned transaction")

    async def rollback(self) -> None:
        raise AssertionError("Repository must not roll back its caller-owned transaction")

    def assert_exhausted(self) -> None:
        """断言测试预设的每一次查询结果都已被消费。"""
        assert self.execute_count == len(self._row_sets), (
            f"Expected {len(self._row_sets)} execute calls, got {self.execute_count}"
        )


class FakeResult:
    def __init__(self, rows: list[object]) -> None:
        self.rows = rows

    def scalars(self) -> FakeScalars:
        return FakeScalars(self.rows)


class FakeScalars:
    def __init__(self, rows: list[object]) -> None:
        self.rows = rows

    def all(self) -> list[object]:
        return self.rows

    def first(self) -> object | None:
        return self.rows[0] if self.rows else None
