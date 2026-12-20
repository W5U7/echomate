# Models Directory Guide

`backend_cloud/app/models/` organizes SQLAlchemy ORM models and shared database
enums by domain:

- `auth.py`: User accounts and login refresh sessions (`User`, `UserSession`).
- `character.py`: Character base records and detailed profile settings (`Character`, `CharacterProfile`).
- `chat.py`: Conversations, message slices, and merge-window turn history (`Conversation`, `Message`, `MergeHistory`).
- `llm_settings.py`: Encrypted per-user LLM slot configs and usage ledger (`UserLLMSlotConfig`, `LLMUsageLedger`).
- `lorebook.py`: Character Lorebook trigger entries (`LorebookEntry`).
- `memory.py`: Unified long-term character memories (`CharacterMemory`) and independent rolling conversation summaries (`ConversationSummary`).
- `enums.py`: Shared `StrEnum` definitions (`UserStatus`, `UserGender`, `MessageSenderType`, `ConversationChannel`).
