# Theme contrast and component exceptions

Semantic status text and surfaces use `--status-*-text` and
`--status-*-surface` in both themes. Controls use `--interactive-focus` for a
2 px keyboard focus outline with a 2 px offset. Disabled form controls use the
theme's `--content-disabled` color without opacity reduction, so text remains
readable in both themes.

The current light tokens use dark status text on pale surfaces; dark mode uses
light status text on deep surfaces. Focus blue is darker in light mode and
lighter in dark mode. These pairings are intended to meet WCAG AA for normal
text and visible focus. Status badges also include a text label and shape, so
color is not the only status signal. Component-level exceptions are limited to
decorative icons and dimmed loading skeletons; neither conveys unique status
or required instructions.

When adding a status or disabled state, use semantic tokens instead of a raw
Tailwind color and keep the text or icon label visible in both themes.
