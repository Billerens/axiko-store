// Raster images stay with the module's local data, outside the editable source tree.
var files = require('lib/axiko').files;
var DIRECTORY = 'data/notes-studio/images';
var MAX_BYTES = 1048576;
var MAX_SIDE = 4096;
var EXTENSIONS = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif' };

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
    if (length < 1 || length > MAX_BYTES) throw new Error('Images must be at most 1 MiB.');
    var bytes = java.lang.reflect.Array.newInstance(java.lang.Byte.TYPE, length);
    input.readFully(bytes);
    if (input.read() !== -1) throw new Error('The uploaded file changed. Select it again.');
    return bytes;
  } finally {
    input.close();
  }
}

function decodeBase64(value) {
  if (typeof value !== 'string' || !value.length || value.length > 4 * Math.ceil(MAX_BYTES / 3) ||
      value.length % 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(value)) throw new Error('Invalid image data or image larger than 1 MiB.');
  var bytes = android.util.Base64.decode(value, android.util.Base64.NO_WRAP);
  if (!bytes.length || bytes.length > MAX_BYTES) throw new Error('Images must be at most 1 MiB.');
  return bytes;
}

function extensionOf(bytes, declared) {
  var options = new android.graphics.BitmapFactory.Options();
  options.inJustDecodeBounds = true;
  android.graphics.BitmapFactory.decodeByteArray(bytes, 0, bytes.length, options);
  var mime = String(options.outMimeType);
  var extension = EXTENSIONS[mime];
  if (!extension || (declared && mime !== declared)) throw new Error('Choose a PNG, JPEG, WebP or GIF image.');
  if (options.outWidth < 1 || options.outHeight < 1 || options.outWidth > MAX_SIDE || options.outHeight > MAX_SIDE) {
    throw new Error('Images must be at most 4096 pixels on each side.');
  }
  return extension;
}

function writeImage(bytes, extension) {
  var folder = new java.io.File(files.path(DIRECTORY));
  if (!folder.isDirectory() && !folder.mkdirs() && !folder.isDirectory()) throw new Error('Could not create the image folder.');
  var fileName = String(java.util.UUID.randomUUID()) + '.' + extension;
  var target = new java.io.File(folder, fileName);
  var temporary = java.io.File.createTempFile('image-', '.part', folder);
  try {
    var stream = new java.io.FileOutputStream(temporary);
    try { stream.write(bytes); }
    finally { stream.close(); }
    if (!temporary.renameTo(target)) throw new Error('Could not save the image.');
  } finally {
    temporary.delete();
  }
  return '/' + DIRECTORY + '/' + fileName;
}

exports.attach = function (args) {
  args = args || {};
  var source = args.path == null ? '' : uploadName(args.path);
  var mime = source ? '' : String(args.mime || '');
  if (!source && !EXTENSIONS[mime]) throw new Error('Choose a PNG, JPEG, WebP or GIF image.');
  var bytes = source ? readUpload(source) : decodeBase64(args.base64);
  var extension = extensionOf(bytes, mime);
  var name = String(args.name || source || ('Image.' + extension)).replace(/[\r\n\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 120);
  return { url: writeImage(bytes, extension), name: name || ('Image.' + extension) };
};
