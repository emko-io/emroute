# `validateParams()` runs only in the browser, so renderings disagree on invalid params

## Problem

`Component.validateParams?()` (`core/component/abstract.component.ts:77`) is
called in exactly one place: the browser element
(`src/element/component.element.ts:265-271`). The server paths skip it:
- SSR HTML: `core/util/widget-resolve.util.ts:89-102` goes from
  `parseAttrsToParams` straight to `getData`.
- SSR Markdown: `core/renderer/md.renderer.ts` (~:130) calls `getData`
  directly.

In the browser, validation runs **before** the SSR-adoption branch (:292). So
a widget with invalid params renders normally (or fails in some unrelated way)
in `/html/`, then switches to its error state when it hydrates. `/md/` never
shows the error at all.

## Fix sketch

About three lines per server path, using the widget's existing error
rendering:
- In `widget-resolve.util.ts`, before `getData`: if `validateParams` returns a
  message, render the error.
- In `md.renderer.ts`, do the same with the Markdown error rendering.

Check the exact `renderError` / Markdown-error signatures and ADR-0003
(triple-rendering parity) before implementing. Add tests: an invalid param
produces the same error state in `/html/`, `/md/` and after hydration.

## Severity

Could. Only `src/widget/page-title.widget.ts` implements the hook today, so
the impact is small. The fix is cheap and makes the three renderings agree.
