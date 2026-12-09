/// One page of a list endpoint (`{data: [...], meta: {page, limit, total, pages, ...}}`).
class Paged<T> {
  const Paged({required this.items, required this.total, this.meta = const {}});
  final List<T> items;
  final int total;
  final Map<String, dynamic> meta;

  static Paged<T> fromEnvelope<T>(
    Map<String, dynamic> envelope,
    T Function(Map<String, dynamic>) parse,
  ) {
    final data = (envelope['data'] as List? ?? const [])
        .cast<Map<String, dynamic>>()
        .map(parse)
        .toList();
    final meta = (envelope['meta'] as Map?)?.cast<String, dynamic>() ?? const {};
    return Paged(items: data, total: (meta['total'] as num?)?.toInt() ?? data.length, meta: meta);
  }
}
