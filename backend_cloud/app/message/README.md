# Message Module Guide

`backend_cloud/app/message` converts inbound user chat messages from HTTP
requests into merged, asynchronously processed, persisted, and SSE-streamed
assistant replies.

Main pipeline:

```text
Frontend
  -> FastAPI route
  -> ChatFlowService.enqueue_user_message(...)
  -> InboundMessageFactory
  -> PostgreSQL: insert raw_user message
  -> RedisMessageWindowCache.enqueue(...)
  -> HTTP 202 queued

MessageWindowWorker
  -> RedisMessageWindowCache.pop_due_batches(...)
  -> MessageProcessor.process(...)
  -> CharacterRuntimeService
  -> PromptAssembler
  -> RetryingLLMClient.invoke_structured(StructuredReply)
  -> ReplySanitizer
  -> ReplyChunker
  -> MessageSender.send_reply_plan(...)
  -> PostgreSQL: insert merge_history and assistant messages
  -> SSEEventPublisher.publish(...)
  -> Redis Stream
  -> /api/aichat/events/stream
  -> Frontend
```

The API process only validates, persists user input, and enqueues merge
windows. LLM calls, reply chunking, assistant message persistence, and SSE
publishing execute in the separate worker process.

## Directory Responsibilities

```text
app/contracts/
  message.py         Shared DTOs, type aliases, and window port abstractions

app/message/
  public.py          Stable public entrypoint for other modules (lazy-loads heavy implementations)
  application/       Runtime policies and MessageEventStream lifecycle boundary
  factory/           Inbound user input normalization into commands
  window/            Redis message merge window cache
  worker/            Independent MessageWindowWorker polling & runner
  processor/         Context resolution, history compression/summary, runtime invocation, and sanitization
    history_summary/ Conversation history summary pipeline and prompts
  chunking/          Sanitized reply slicing and delay scheduling
  sender/            Persistence of assistant messages / merge_history and SSE publishing
```

- `MessageProcessor` produces and sanitizes a complete reply; it never slices
  chunks, writes assistant messages, or publishes SSE events.
- `MessageSender` handles persistence and SSE event delivery; it never generates
  reply content.
- `SSEEventPublisher` bridges events to Redis Streams without business logic;
  `MessageEventStream` wraps it with subscription and shutdown lifecycle
  management.

## Public Boundary

Production modules outside `app.message` must import only from the stable
public entrypoints:

```python
from app.contracts.message import PendingMessageBatch
from app.message.public import MessageEventStream, resolve_chunk_timing
```

- `app/contracts/message.py` is the single source of truth for DTOs, type
  aliases, and abstract window ports.
- `app/message/public.py` exports runtime policies and lazily loads concrete
  implementations to avoid import-time circular dependencies with services.
- Modules inside `app.message` must not import `app.services`.
- `ChatFlowService` and `MessageWindowWorker` accept dependency injection;
  default `MessageSender`, proactive publishing, and `MessageEventStream` share
  the same underlying publisher, while explicitly injected senders own their
  own publisher lifecycle.

## Core Data Objects

```text
InboundUserMessageCommand
  user_id, character_id, conversation_id, user_message_id,
  raw_text, normalized_text, request_id, trace_id, received_at

PendingMessageBatch
  user_id, character_id, conversation_id, request_ids, messages,
  merged_text, window_started_at, window_closed_at, trace_id

ProcessedReplyResult
  full_reply_text, sanitized_reply_text, merged_user_content,
  emotion, request_ids, trace_id

ReplyChunkPlan
  chunk_list, chunk_count, chunk_strategy, timing, request_ids, trace_id
```

## SSE Events

Events are published to the per-user Redis Stream:

```text
sse:stream:user:{user_id}
```

Event types:

```text
connected
heartbeat
processing
reply_chunk
reply_done
error
```

## Common Extension Points

- Merge window & chunk timing policies: `backend_cloud/app/message/application/runtime_policies.py`
- SSE / Publisher lifecycle: `backend_cloud/app/message/application/event_stream.py`
- Worker polling loop: `backend_cloud/app/message/worker/window_worker.py`
- Reply sanitization: `backend_cloud/app/message/processor/reply_sanitizer.py`
- Reply chunking: `backend_cloud/app/message/chunking/reply_chunker.py`
- SSE payload builders: `backend_cloud/app/message/sender/payloads.py`
- Redis SSE bridge: `backend_cloud/app/message/sender/publisher.py`

## Tests

```powershell
cd backend_cloud
uv run pytest tests/message -q
uv run pytest tests/conversation -q
uv run pytest tests/services -q
uv run pytest tests/architecture/test_module_boundaries.py -q
```
