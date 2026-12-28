# Glossary

[Documentation](../guide.md) · Reference

| Term | Meaning |
| --- | --- |
| Backend | The selected llama.cpp build that discovers devices and performs inference. |
| Server | The running llama.cpp process supervised by Straggler. |
| Saved configuration | A named selection of Model, Model settings and Chat. A profile is the legacy format. |
| Context window | The token budget shared by instructions, files, conversation, and the reply. A local model's per-request context is the running llama.cpp slot capacity. |
| Token | A unit of text counted by the model backend. |
| Summary | A saved account of older exchanges used to reduce the next request's context. |
| Attachment | A file copied into a conversation's storage, or held in memory during a temporary chat. |
| Project file | A stored document shared across a project's chats when included. |
| Linked-folder file | An original accessed under a folder grant, with permissions controlled by Tools. |
| Projector | A companion model file used by a compatible vision model to process images. |

---

← [Storage and migration](storage.md) · [Guide index](../guide.md)
