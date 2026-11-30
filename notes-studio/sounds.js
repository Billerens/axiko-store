// Sounds stay with the module's local data, outside the editable source tree.
var files = require('lib/axiko').files;
var DIRECTORY = 'data/notes-studio/sounds';
var MAX_BYTES = 26214400;
// Extension -> container family, checked against the file header.
var FAMILIES = { mp3: 'mpeg', aac: 'mpeg', wav: 'wav', ogg: 'ogg', oga: 'ogg', opus: 'ogg', m4a: 'mp4', flac: 'flac', weba: 'webm', webm: 'webm' };
var MIMES = {
  'audio/mpeg': 'mp3', 'audio/mp3': 'mp3', 'audio/aac': 'aac', 'audio/aacp': 'aac',
  'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/wave': 'wav', 'audio/vnd.wave': 'wav',
  'audio/ogg': 'ogg', 'application/ogg': 'ogg', 'audio/opus': 'opus',
  'audio/mp4': 'm4a', 'audio/x-m4a': 'm4a', 'audio/m4a': 'm4a',
  'audio/flac': 'flac', 'audio/x-flac': 'flac', 'audio/webm': 'weba'
};
var CHOICE = 'Choose an MP3, WAV, OGG, M4A, AAC, FLAC or Opus sound.';

function uploadName(path) {
  var match = /^\/?data\/uploads\/([^\/\\\u0000-\u001f\u007f]+)$/.exec(String(path));
  if (!match || match[1] === '.' || match[1] === '..') throw new Error('Choose a file in data/uploads.');
  return match[1];
}

function readUpload(name) {
  var base = new java.io.File(files.path('data/uploads')).getCanonicalFile();
  var file = new java.io.File(base, name);
  if (!file.isFile() || !file.equals(file.getCanonicalFile())) throw new Error('The uploaded file is unavailable.');
  var input = new java.io.RandomAccessFile(file, 'r');
  try {
    var length = Number(input.length());
    if (length < 1 || length > MAX_BYTES) throw new Error('Sounds must be at most 25 MiB.');
    var bytes = java.lang.reflect.Array.newInstance(java.lang.Byte.TYPE, length);
    input.readFully(bytes);
    if (input.read() !== -1) throw new Error('The uploaded file changed. Select it again.');
    return bytes;
  } finally {
    input.close();
  }
}

function decodeBase64(value) {
  if (typeof value !== 'string' || !value.length || value.length > 4 * Math.ceil(MAX_BYTES / 3) || value.length % 4) {
    throw new Error('Invalid sound data or sound larger than 25 MiB.');
  }
  var bytes;
  try { bytes = android.util.Base64.decode(value, android.util.Base64.NO_WRAP); }
  catch (error) { throw new Error('Invalid sound data or sound larger than 25 MiB.'); }
  if (!bytes.length || bytes.length > MAX_BYTES) throw new Error('Sounds must be at most 25 MiB.');
  return bytes;
}

function byteAt(bytes, index) {
  return index < bytes.length ? bytes[index] & 255 : -1;
}

function startsWith(bytes, offset, text) {
  for (var i = 0; i < text.length; i++) {
    if (byteAt(bytes, offset + i) !== text.charCodeAt(i)) return false;
  }
  return true;
}

function familyOf(bytes) {
  if (startsWith(bytes, 0, 'RIFF') && startsWith(bytes, 8, 'WAVE')) return 'wav';
  if (startsWith(bytes, 0, 'OggS')) return 'ogg';
  if (startsWith(bytes, 0, 'fLaC')) return 'flac';
  if (startsWith(bytes, 4, 'ftyp')) return 'mp4';
  if (byteAt(bytes, 0) === 0x1a && byteAt(bytes, 1) === 0x45 && byteAt(bytes, 2) === 0xdf && byteAt(bytes, 3) === 0xa3) return 'webm';
  if (startsWith(bytes, 0, 'ID3') || (byteAt(bytes, 0) === 0xff && (byteAt(bytes, 1) & 0xe0) === 0xe0)) return 'mpeg';
  return '';
}

function extensionOf(bytes, extension) {
  if (!extension || FAMILIES[extension] !== familyOf(bytes)) throw new Error(CHOICE);
  return extension === 'webm' ? 'weba' : extension;
}

function writeSound(bytes, extension) {
  var folder = new java.io.File(files.path(DIRECTORY));
  if (!folder.isDirectory() && !folder.mkdirs() && !folder.isDirectory()) throw new Error('Could not create the sound folder.');
  var fileName = String(java.util.UUID.randomUUID()) + '.' + extension;
  var target = new java.io.File(folder, fileName);
  var temporary = java.io.File.createTempFile('sound-', '.part', folder);
  try {
    var stream = new java.io.FileOutputStream(temporary);
    try { stream.write(bytes); }
    finally { stream.close(); }
    if (!temporary.renameTo(target)) throw new Error('Could not save the sound.');
  } finally {
    temporary.delete();
  }
  return '/' + DIRECTORY + '/' + fileName;
}

function nameExtension(name) {
  var match = /\.([A-Za-z0-9]{2,5})$/.exec(String(name || ''));
  return match ? match[1].toLowerCase() : '';
}

exports.attach = function (args) {
  args = args || {};
  var source = args.path == null ? '' : uploadName(args.path);
  var mime = source ? '' : String(args.mime || '').toLowerCase().split(';')[0].trim();
  var extension = source ? nameExtension(source) : (MIMES[mime] || '');
  if (!source && !extension) throw new Error(CHOICE);
  if (!FAMILIES[extension]) throw new Error(CHOICE);
  var bytes = source ? readUpload(source) : decodeBase64(args.base64);
  // A declared name may refine the extension (for example Opus in an Ogg container).
  var named = nameExtension(args.name);
  if (!source && named && FAMILIES[named] && FAMILIES[named] === FAMILIES[extension]) extension = named;
  extension = extensionOf(bytes, extension);
  var name = String(args.name || source || ('Sound.' + extension)).replace(/[\r\n\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 120);
  return { url: writeSound(bytes, extension), name: name || ('Sound.' + extension) };
};
