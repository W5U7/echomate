"""会话模块对外公开的稳定入口。"""

from app.conversation.application._transaction import (
    commit_or_rollback,
    reload_conversation_or_raise,
)
from app.conversation.application.history import (
    clear_conversation_messages,
    get_conversation_messages,
    get_or_create_character_conversation,
)
from app.conversation.application.message_enqueue import enqueue_user_message
from app.conversation.application.results import (
    ClearConversationMessagesResult,
    ConversationMessagesResult,
    QueueMessageResult,
)

__all__ = (
    "ClearConversationMessagesResult",
    "ConversationMessagesResult",
    "QueueMessageResult",
    "clear_conversation_messages",
    "commit_or_rollback",
    "enqueue_user_message",
    "get_conversation_messages",
    "get_or_create_character_conversation",
    "reload_conversation_or_raise",
)
