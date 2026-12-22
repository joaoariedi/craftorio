@screen-language
Feature: Text fits in narrow panels
  At the window's minimum size, in English and in Portuguese (Brasil), text stays inside its card: a
  long value ends in "…" with the whole text in its tooltip, a long sentence wraps, buttons wrap. A
  status pill never wraps; the title next to it gives way instead.

  # #443: the Run screen's Overview (data-testid run-side-column) holds the suite card
  # (run-suite-card): its step name, its scope badge ("Only the affected tests" / "Só os testes
  # afetados"), each test file path (run-suite-file, NEW) with the reason it ran. The run "-nar00443"
  # is seeded finished (features/steps/narrow-panels.steps.js): its suite ran only the affected test
  # files, three of them with long paths and long reasons. "Passes the edge of its card" = a text's
  # visible part reaches past the nearest card (or the column), or is cut by its box without "…"; a
  # text cut with "…" must carry its whole text in a tooltip. The scratch workspace line is not
  # checked: the seeded run has no scratch workspace.
  # #437: the run list's rows (Workflows › Runs) at the minimum window size. A pill (the status label,
  # data-testid status-label) stays on one line and shows its whole label; the run's title next to it
  # (data-testid run-title-text, NEW) ends in "…" with the whole title in its tooltip. The run
  # "-pil00437" is seeded finished with a task too long for its row. Journey (#220): the run list first,
  # then the run "-nar00443" opened from it ("I open the run … from the runs list" searches it again).
  @issue-437 @issue-443
  Scenario Outline: In <language>, the run list's pills and long titles, then a run's suite card, keep their text inside at the minimum window size
    Given the app is open in "<language>" at its minimum window size
    And the demo project has a finished AI Development run "pil00437" whose title is too long for its row
    And the demo project has a finished AI Development run "nar00443" whose suite ran only affected test files with long paths
    When I open the runs list
    Then every status pill on the run list stays on one line, whole
    When I search the runs list for "pil00437"
    Then the title of the run list row of "pil00437" ends in "…" with the whole title in its tooltip
    And every status pill on the run list stays on one line, whole
    When I open the run "nar00443" from the runs list
    Then no text in the run's Overview passes the edge of its card
    And the suite card's long test file paths wrap and keep the whole path in their tooltip

    Examples:
      | language           |
      | Português (Brasil) |
      | English            |

  # #437's short Portuguese labels of the status pills: apps/desktop/test/i18n-ptbr-220.test.js (#220)
