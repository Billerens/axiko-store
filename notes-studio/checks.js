var notes = require('./main.js');

// An installed-module check that can run without modifying the owner's documents.
exports['List and open local documents'] = function (t) {
  var page = notes.list({ limit: 1 });
  t.ok(Array.isArray(page.items) && page.items.length <= 1, 'The document list is paginated.');
  t.ok(page.total >= page.items.length, 'The list reports its total.');
  if (!page.items.length) return;
  var item = page.items[0];
  var document = notes.get({ id: item.id });
  t.equal(document.id, item.id, 'The item opens the same document.');
  t.equal(typeof document.body, 'string', 'The document has Markdown source.');
};
