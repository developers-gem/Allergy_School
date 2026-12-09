import 'dart:typed_data';

import 'api_client.dart';
import 'queries.dart';

/// Uploads a file the way every client does: `POST /files` (the server checks purpose and
/// permission and returns a short-lived signed URL) → send the bytes there →
/// `POST /files/:id/complete` (the server checks type and size). Returns the file id.
Future<String> uploadFile(
  ApiClient api, {
  required String schoolId,
  required Uint8List bytes,
  required String purpose,
  required String mimeType,
  required String filename,
  String? studentId,
}) async {
  final base = '/schools/$schoolId';
  final created = asMap(
    await api.post(
      '$base/files',
      body: {
        'purpose': purpose,
        'filename': filename,
        'mimeType': mimeType,
        'sizeBytes': bytes.length,
        'studentId': ?studentId,
      },
    ),
  );
  final file = created.m('file');
  final upload = created.m('upload');
  await api.putSigned(
    upload.s('url'),
    bytes,
    upload.m('headers').map((k, v) => MapEntry(k, '$v')),
    method: upload.s('method').isEmpty ? 'PUT' : upload.s('method'),
  );
  await api.post('$base/files/${file.s('id')}/complete');
  return file.s('id');
}

/// `image/png` for .png names, otherwise `image/jpeg` (what the camera produces).
({String mime, String name}) imageType(String filename, String stem) {
  final png = filename.toLowerCase().endsWith('.png');
  return png ? (mime: 'image/png', name: '$stem.png') : (mime: 'image/jpeg', name: '$stem.jpg');
}
