import 'dart:typed_data';

import '../../../core/networking/api_client.dart';
import '../../../core/networking/queries.dart';
import '../../../core/networking/uploads.dart';

class TasksRepository {
  TasksRepository(this._api, this.schoolId);
  final ApiClient _api;
  final String schoolId;
  String get _base => '/schools/$schoolId/tasks';

  Future<Map<String, dynamic>> task(String id) async => asMap(await _api.get('$_base/$id'));

  /// Moves a task. Which moves are offered comes from the task's `can.nextStatuses`; the
  /// server checks the move and that a note is given where one is required.
  Future<Map<String, dynamic>> setStatus(String id, String status, String note) async =>
      asMap(await _api.post('$_base/$id/status', body: {'status': status, 'note': note}));

  Future<void> comment(String id, String body) =>
      _api.post('$_base/$id/comments', body: {'body': body});

  Future<void> attachPhoto(String id, Uint8List bytes, String pickedName) async {
    final type = imageType(pickedName, 'task-photo');
    final fileId = await uploadFile(
      _api,
      schoolId: schoolId,
      bytes: bytes,
      purpose: 'task_attachment',
      mimeType: type.mime,
      filename: type.name,
    );
    await _api.post('$_base/$id/attachments', body: {'fileId': fileId});
  }
}
