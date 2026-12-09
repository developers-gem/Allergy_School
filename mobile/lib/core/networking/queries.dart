import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../providers.dart';

/// Read-only GET of an API path, returning the envelope's `data`. Screens that only display
/// what the server returns use this; actions go through feature repositories.
final apiGet = FutureProvider.autoDispose.family<dynamic, String>(
  (ref, path) => ref.watch(apiClientProvider).get(path),
);

/// GET returning the whole `{data, meta}` envelope (paged lists, unread counts).
final apiList = FutureProvider.autoDispose.family<Map<String, dynamic>, String>(
  (ref, path) => ref.watch(apiClientProvider).getEnvelope(path),
);

/// Helpers for reading JSON maps without casts everywhere.
extension JsonRead on Map<String, dynamic> {
  String s(String key) => (this[key] as String?) ?? '';
  String? sn(String key) => this[key] as String?;
  int i(String key) => (this[key] as num?)?.toInt() ?? 0;
  bool b(String key) => this[key] == true;
  Map<String, dynamic> m(String key) => (this[key] as Map?)?.cast<String, dynamic>() ?? const {};
  Map<String, dynamic>? mn(String key) => (this[key] as Map?)?.cast<String, dynamic>();
  List<Map<String, dynamic>> l(String key) =>
      (this[key] as List? ?? const []).map((e) => (e as Map).cast<String, dynamic>()).toList();
  List<String> ls(String key) => (this[key] as List? ?? const []).cast<String>();
}

List<Map<String, dynamic>> asMaps(Object? v) =>
    (v as List? ?? const []).map((e) => (e as Map).cast<String, dynamic>()).toList();

Map<String, dynamic> asMap(Object? v) => (v as Map).cast<String, dynamic>();
