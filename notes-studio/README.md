# Notes

English · [Русский](README.ru.md)

Create a Markdown document for a note, plan or checklist. Saved documents open in reading
mode. Checking an item saves it immediately. Open a Mermaid diagram to zoom and pan it.
Choose **Edit** in the document menu to switch between source, preview and split view. Use the toolbar to format a selection and insert a task
list, pick or paste an image, add a sound, or add a diagram with a fenced `mermaid` block.

Create a draft using **Write with an agent** and choose one of your Axiko agents. The prompt
starts a dedicated conversation. The agent can use its available research tools and ask you
questions in that chat. It writes to the linked Notes document, which remains editable.
**Agent conversation** reopens the associated chat. Save revisions protect edits made in the
editor while an agent is working.

Use `/notes` to open the library or `/note-draft [topic]` to ask the current agent for a Markdown document from either Axiko chat. The draft opens as a card that can be saved to Notes.

## Data and agent API

Notes uses `data/notes-studio.db` and `data/notes-studio/images/` and `data/notes-studio/sounds/`. Other modules' note databases
are independent. Documents store Markdown as text. The catalog package carries the executable
and its local resources. Axiko backups contain the database and images.

From an agent with the `js_eval` tool, use the same API as the editor:

```javascript
var notes = require('modules/notes-studio/main.js');
var created = notes.save({
  title: 'Prepare the trip',
  body: '## Tasks\n\n- [ ] Confirm the dates\n- [ ] Book transport',
  tags: ['travel']
});

var current = notes.get({ id: created.id });
notes.save({ id: current.id, rev: current.rev, body: current.body + '\n- [ ] Pack a charger' });
```

`list({query, tag, archived, limit, offset})` returns `{items, total}`. `get({id})`
returns the Markdown document. `save`, `pin` and `archive` require the current `rev` when
updating an existing document. Read the document again if a concurrent edit changed its
revision. The API still accepts the legacy `kind` field for existing integrations.

`attachImage` accepts a local upload path, such as `data/uploads/photo.jpg`, or a raster image
as `{name, mime, base64}`. Use the returned local `url` in Markdown. Store rendered text and
drawings as Markdown.

`attachSound` takes the same input for an MP3, WAV, OGG, M4A, AAC, FLAC or Opus sound up to 25 MiB:
a path such as `data/uploads/voice.mp3`, or `{name, mime, base64}` with a type such as `audio/mpeg`. It
returns `{url, name}`. Put the `url` alone in a paragraph, as `![Caption](url)` or `[Caption](url)`.
Reading view and preview show it as a player with the caption above it. Keep rendered output separate from the editable source.
