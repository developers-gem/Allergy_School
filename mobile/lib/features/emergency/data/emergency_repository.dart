import '../../../core/networking/api_client.dart';
import '../../../core/networking/queries.dart';
import '../../../core/security/ids.dart';

/// Emergency mode and incident reports. No AI is involved anywhere in this flow.
class EmergencyRepository {
  EmergencyRepository(this._api, this.schoolId);
  final ApiClient _api;
  final String schoolId;
  String get _base => '/schools/$schoolId';

  Future<List<Map<String, dynamic>>> search(String q) async =>
      asMaps(await _api.get('$_base/emergency/students', query: {'q': q}));

  /// Starts emergency mode, or joins the one already running for this student.
  Future<String> start(String studentId, String location) async {
    final r = asMap(
      await _api.post('$_base/emergency', body: {'studentId': studentId, 'location': location}),
    );
    return r['incidentId'] as String;
  }

  Future<Map<String, dynamic>> view(String incidentId) async =>
      asMap(await _api.get('$_base/incidents/$incidentId/emergency'));

  /// Records a checklist step. The client event id makes a retry safe.
  Future<void> record(
    String incidentId,
    String type, {
    String device = '',
    String to = '',
    String text = '',
  }) => _api.post(
    '$_base/incidents/$incidentId/events',
    body: {'type': type, 'device': device, 'to': to, 'text': text, 'clientEventId': uuidV4()},
  );

  Future<void> end(String incidentId, String text) =>
      _api.post('$_base/incidents/$incidentId/end', body: {'text': text});

  /// A report written after the fact (near miss, possible exposure), without emergency mode.
  Future<Map<String, dynamic>> report({
    required String studentId,
    required String category,
    required DateTime occurredAt,
    required String location,
    required String description,
  }) async => asMap(
    await _api.post(
      '$_base/incidents',
      body: {
        'studentId': studentId,
        'category': category,
        'occurredAt': occurredAt.toUtc().toIso8601String(),
        'location': location,
        'description': description,
      },
    ),
  );
}
