"""跨上传能力共享的稳定存储路径。"""

from pathlib import Path


UPLOAD_ROOT = Path("uploads")
SCREEN_OBSERVATION_ROOT = Path("private_uploads/screen_observations")


def _resolve_storage_root(root: Path) -> Path:
    return root.resolve() if root.is_absolute() else (Path.cwd() / root).resolve()


def get_upload_root() -> Path:
    """返回公共上传根目录，保持既有相对路径解析语义。"""
    return _resolve_storage_root(UPLOAD_ROOT)


def get_screen_observation_root() -> Path:
    """返回不会被公共静态目录暴露的截图存储根目录。"""
    return _resolve_storage_root(SCREEN_OBSERVATION_ROOT)
