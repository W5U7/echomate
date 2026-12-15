# Models Directory Guide

`backend_cloud/app/models/` organizes SQLAlchemy ORM models and shared database
enums by domain:

- `auth.py`: User accounts and login refresh sessions (`User`, `UserSession`).
- `character.py`: Character base records and detailed profile settings (`Character`, `CharacterProfile`).
- `chat.py`: Conversations, message slices, merge-window turn history, and dead-letter records (`Conversation`, `Message`, `MergeHistory`, `MessageDeadLetter`).
- `live2d_proactive_task.py`: Durable PostgreSQL proactive Live2D task queue (`Live2DProactiveTask`).
- `lorebook.py`: Character Lorebook trigger entries (`LorebookEntry`).
- `memory.py`: Long-term memory records (`UserProfileFact`, `RelationshipEvent`, `ConversationSummary`, `ExplicitNote`).
- `debug.py`: AI runtime debugging and audit records (`PromptAssemblyReportRecord`, `LLMRawOutput`).
- `screen_observation_debug.py`: Screen observation analysis debug, fingerprint, and lease records (`ScreenObservationDebugRecord`).
- `enums.py`: Shared `StrEnum` definitions (`UserStatus`, `UserGender`, `MessageSenderType`, `ConversationChannel`, `MergeHistoryStatus`, `MessageDeadLetterStatus`, `MemoryRecordStatus`).
