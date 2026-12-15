"""屏幕截图支持格式与文件头识别规则。"""

SCREEN_OBSERVATION_CONTENT_TYPES = {
    "image/jpeg",
    "image/png",
    "image/webp",
}


def detect_screen_observation_image_type(content: bytes) -> tuple[str, str] | None:
    """根据文件头识别截图 MIME 类型和规范扩展名。"""
    if content.startswith(b"\xff\xd8\xff"):
        return "image/jpeg", ".jpg"
    if content.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png", ".png"
    if len(content) >= 12 and content.startswith(b"RIFF") and content[8:12] == b"WEBP":
        return "image/webp", ".webp"
    return None
