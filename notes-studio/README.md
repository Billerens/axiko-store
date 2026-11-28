# Notes

English · [Русский](README.ru.md)

An Axiko workspace for Markdown documents, notes, plans and checklists. Use the editor toolbar
to format a selection or write Markdown directly. Switch between source, preview and split view.
Add an image from the file picker or paste it from the clipboard. A fenced `mermaid` block
contains the source for a diagram.

Create a draft using **Write with an agent** and choose one of your Axiko agents. The prompt
starts a dedicated conversation. The agent can use its available research tools and ask you
questions in that chat. It writes to the linked Notes document, which remains editable.
**Agent conversation** reopens the associated chat. Save revisions protect edits made in the
editor while an agent is working.

## Data and agent API

Notes uses `data/notes-studio.db` and `data/notes-studio/images/`. Other modules' note databases
are independent. Documents store Markdown as text. The catalog package carries the executable
and its local resources. Axiko backups contain the database and images.

From an agent with the `js_eval` tool, use the same API as the editor:

```javascript
var notes = require('modules/notes-studio/main.js');
var created = notes.save({
  title: 'Prepare the trip',
  kind: 'plan',
  body: '## Tasks\n\n- [ ] Confirm the dates\n- [ ] Book transport',
  tags: ['travel']
});

var current = notes.get({ id: created.id });
notes.save({ id: current.id, rev: current.rev, body: current.body + '\n- [ ] Pack a charger' });
```

`list({query, tag, kind, archived, limit, offset})` returns `{items, total}`. `get({id})`
returns the Markdown document. `save`, `pin` and `archive` require the current `rev` when
updating an existing document. Read the document again if a concurrent edit changed its
revision. `kind` accepts `document`, `note`, `plan` and `checklist`.

`attachImage` accepts a local upload path, such as `data/uploads/photo.jpg`, or a raster image
as `{name, mime, base64}`. Use the returned local `url` in Markdown. Store rendered text and
drawings as Markdown. Keep rendered output separate from the editable source.
