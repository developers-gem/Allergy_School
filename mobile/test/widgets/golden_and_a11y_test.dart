import 'package:allergy_school/core/networking/api_error.dart';
import 'package:allergy_school/core/theme/theme.dart';
import 'package:allergy_school/core/widgets/blocks.dart';
import 'package:allergy_school/core/widgets/states.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

import '../support/fake_api.dart';
import '../support/harness.dart';

Widget frame(Widget child) => MaterialApp(
  debugShowCheckedModeBanner: false,
  theme: buildTheme(),
  home: Scaffold(body: SafeArea(child: child)),
);

void main() {
  testWidgets('golden: building blocks (status, notices, AI draft frame, plan)', (tester) async {
    tester.view.physicalSize = const Size(1236, 2100);
    tester.view.devicePixelRatio = 3;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(
      frame(
        const ScreenList(
          children: [
            Wrap(
              spacing: 8,
              runSpacing: 8,
              children: [
                StatusChip('Open', tone: Tone.navy),
                StatusChip('In progress', tone: Tone.teal),
                StatusChip('Blocked', tone: Tone.amber),
                StatusChip('Emergency active', tone: Tone.red),
                StatusChip('Completed'),
              ],
            ),
            Notice(tone: Tone.red, title: 'Verified allergies', text: 'Peanut'),
            Notice(text: 'The approved plan takes precedence.'),
            AiDraftFrame(child: Text('Ingredients: oats, peanuts (FICTIONAL)')),
            Panel(
              title: 'Approved plan',
              child: PlanSections(
                sections: [
                  {
                    'key': 'response_steps',
                    'title': 'What to do',
                    'paragraphs': [
                      {'pid': 'p1', 'text': 'FICTIONAL EXAMPLE: call emergency services.'},
                    ],
                  },
                  {
                    'key': 'warning_signs',
                    'title': 'Warning signs',
                    'paragraphs': [
                      {'pid': 'p2', 'text': 'FICTIONAL EXAMPLE: hives.'},
                    ],
                  },
                ],
                highlightKey: 'response_steps',
              ),
            ),
          ],
        ),
      ),
    );
    await expectLater(find.byType(ScreenList), matchesGoldenFile('goldens/blocks.png'));
  });

  testWidgets('golden: states (empty and error)', (tester) async {
    tester.view.physicalSize = const Size(1236, 1800);
    tester.view.devicePixelRatio = 3;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(
      frame(
        Column(
          children: [
            const Expanded(
              child: EmptyState(title: 'No tasks here', message: 'New tasks appear here.'),
            ),
            Expanded(
              child: ErrorState(error: ApiFailure.network(), onRetry: () {}),
            ),
          ],
        ),
      ),
    );
    await expectLater(find.byType(Column).first, matchesGoldenFile('goldens/states.png'));
  });

  testWidgets('golden + accessibility: sign-in screen', (tester) async {
    final semantics = tester.ensureSemantics();
    final h = AppHarness(signedIn: false);
    await h.pump(tester);
    await expectLater(find.byType(MaterialApp), matchesGoldenFile('goldens/login.png'));
    await expectLater(tester, meetsGuideline(androidTapTargetGuideline));
    await expectLater(tester, meetsGuideline(iOSTapTargetGuideline));
    await expectLater(tester, meetsGuideline(labeledTapTargetGuideline));
    await expectLater(tester, meetsGuideline(textContrastGuideline));
    semantics.dispose();
  });

  testWidgets('accessibility: staff home and emergency entry', (tester) async {
    final semantics = tester.ensureSemantics();
    final h = AppHarness(
      roles: ['teacher'],
      permissions: ['student.read', 'incident.report', 'training.take', 'school.read'],
    );
    h.api.on('GET /schools/aaaaaaaaaaaaaaaaaaaaaaaa/training/mine', (_) => Reply.data([]));
    await h.pump(tester);
    expect(find.bySemanticsLabel('Start emergency mode'), findsOneWidget);
    await expectLater(tester, meetsGuideline(androidTapTargetGuideline));
    await expectLater(tester, meetsGuideline(labeledTapTargetGuideline));
    await expectLater(tester, meetsGuideline(textContrastGuideline));
    semantics.dispose();
  });

  testWidgets('AsyncView: empty state replaces an empty list', (tester) async {
    await tester.pumpWidget(
      frame(
        AsyncView<List<int>>(
          value: const AsyncData([]),
          isEmpty: (d) => d.isEmpty,
          empty: const EmptyState(title: 'Nothing here'),
          builder: (d) => Text('${d.length} items'),
        ),
      ),
    );
    expect(find.text('Nothing here'), findsOneWidget);
    expect(find.text('0 items'), findsNothing);
  });
}
