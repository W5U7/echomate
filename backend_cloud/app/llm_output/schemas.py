from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict


ReplyEmotion = Literal["calm", "sad", "angry", "happy", "disappointed"]


class StructuredReply(BaseModel):
    model_config = ConfigDict(extra="forbid")

    visible_text: str
    emotion: ReplyEmotion
