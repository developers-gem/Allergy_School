import 'dart:typed_data';

import '../../../core/networking/api_client.dart';
import '../../../core/networking/queries.dart';
import '../../../core/networking/uploads.dart';
import '../../../core/security/ids.dart';

/// Label photos are uploaded with a signed URL, read by the AI gateway into an unreviewed
/// draft, confirmed by a person, checked against verified allergies by the server and only
/// then decided. The app never decides or matches anything itself.
class CafeteriaRepository {
  CafeteriaRepository(this._api, this.schoolId);
  final ApiClient _api;
  final String schoolId;
  String get _base => '/schools/$schoolId';

  /// Uploads a label photo (see [uploadFile]) and returns its file id.
  Future<String> uploadLabelPhoto(
    Uint8List bytes, {
    required String mimeType,
    required String filename,
  }) => uploadFile(
    _api,
    schoolId: schoolId,
    bytes: bytes,
    purpose: 'cafeteria_label',
    mimeType: mimeType,
    filename: filename,
  );

  /// Creates the label and its review (with an AI draft when the gateway could read it).
  Future<Map<String, dynamic>> createLabel({
    required String source,
    String productName = '',
    String rawText = '',
    String? imageFileId,
    String? menuItemId,
  }) async {
    final r = asMap(
      await _api.post(
        '$_base/cafeteria/labels',
        body: {
          'source': source,
          'productName': productName,
          if (source != 'photo') 'rawText': rawText,
          'imageFileId': ?imageFileId,
          'menuItemId': ?menuItemId,
        },
      ),
    );
    return r.m('review');
  }

  Future<Map<String, dynamic>> review(String id) async =>
      asMap(await _api.get('$_base/cafeteria/reviews/$id'));

  Future<Map<String, dynamic>> confirm(
    String reviewId, {
    required String productName,
    required String ingredientsText,
    required String allergenStatement,
    required bool readable,
    required bool acknowledgedAiDraft,
  }) async => asMap(
    await _api.post(
      '$_base/cafeteria/reviews/$reviewId/confirm',
      body: {
        'productName': productName,
        'ingredientsText': ingredientsText,
        'allergenStatement': allergenStatement,
        'readable': readable,
        'acknowledgedAiDraft': acknowledgedAiDraft,
      },
    ),
  );

  /// Records the outcome. Keep the same [key] when retrying the same decision.
  Future<Map<String, dynamic>> decide(
    String reviewId,
    String decision,
    String notes,
    String key,
  ) async => asMap(
    await _api.post(
      '$_base/cafeteria/reviews/$reviewId/decision',
      body: {'decision': decision, 'notes': notes, 'idempotencyKey': key},
    ),
  );

  static String newKey() => idempotencyKey();
}
