# Models Directory Guide

`backend_cloud/app/models/` organizes SQLAlchemy ORM models and shared database
enums by domain:

- `auth.py`: User accounts and login refresh sessions (`User`, `UserSession`).
- `character.py`: Character base records and detailed profile settings (`Character`, `CharacterProfile`).
- `chat.py`: Conversations, message slices, and merge-window turn history (`Conversation`, `Message`, `MergeHistory`).
- `live2d_proactive_task.py`: Durable PostgreSQL proactive Live2D task queue (`Live2DProactiveTask`).
- `llm_settings.py`: Encrypted per-user LLM slot configs and usage ledger (`UserLLMSlotConfig`, `LLMUsageLedger`).
- `lorebook.py`: Character Lorebook trigger entries (`LorebookEntry`).
- `memory.py`: Long-term memory records (`UserProfileFact`, `RelationshipEvent`, `ConversationSummary`, `ExplicitNote`).
- `enums.py`: Shared `StrEnum` definitions (`UserStatus`, `UserGender`, `MessageSenderType`, `ConversationChannel`, `MemoryRecordStatus`).
