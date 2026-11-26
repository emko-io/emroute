# JSON Schema for widget params, route params, and CMS form generation

## Problem

Widget params are `Record<string, unknown>` at runtime. The optional
`validateParams()` hook is manual — each widget hand-writes validation logic
returning `string | undefined`. No runtime type information exists for:

- What params a widget accepts (types, constraints, defaults, enums)
- What getData returns (shape, required fields)
- What dynamic route params expect (format, pattern)

This blocks CMS-style authoring: a browser editor can't generate param forms,
can't validate input before render, can't show a widget catalog with typed
param descriptions. TypeScript generics erase at runtime — they help
developers but not the CMS.

## Solution

Leverage emkore's existing `JsonSchema` type and `ValidatorBuilder` pattern.
Components declare a static `paramsSchema` (JSON Schema object). The framework
reads it at scan time, includes it in manifests, and validates against it
automatically.

### 1. Static paramsSchema on components

```js
// newsletter.widget.js
export default class Newsletter extends WidgetComponent {
  name = 'newsletter';

  static paramsSchema = {
    type: 'object',
    properties: {
      emailLabel: { type: 'string', minLength: 1 },
      buttonText: { type: 'string', default: 'Subscribe' },
      theme:      { type: 'string', enum: ['light', 'dark'] }
    },
    required: ['emailLabel']
  };
}
```

Works in plain JS — no TypeScript needed. CMS authors can write widgets with
self-describing params.

### 2. Manifest enrichment

`scanWidgets()` reads `paramsSchema` from the module's static field (or
default export constructor) and includes it in the widget manifest:

```json
{
  "name": "newsletter",
  "modulePath": "/widgets/newsletter/newsletter.widget.js",
  "tagName": "widget-newsletter",
  "paramsSchema": {
    "type": "object",
    "properties": {
      "emailLabel": { "type": "string", "minLength": 1 },
      "buttonText": { "type": "string", "default": "Subscribe" },
      "theme":      { "type": "string", "enum": ["light", "dark"] }
    },
    "required": ["emailLabel"]
  }
}
```

CMS reads manifest → generates param forms without loading widget modules.

### 3. Auto-validation replaces validateParams()

A small `validateAgainstSchema(data, schema)` utility (~50 lines, no deps)
runs on both server and browser:

- **SSR**: widget resolution validates parsed HTML attrs against paramsSchema
  before calling getData. Returns useful error on mismatch.
- **Browser**: `ComponentElement` validates params in `connectedCallback()`
  if schema exists. Replaces manual `validateParams()` — backward compatible
  since validateParams() remains as an override.

### 4. Route param schemas

Pages can declare schemas for dynamic route params:

```js
// users/[id]/index.page.js
export default class UserPage extends PageComponent {
  static paramsSchema = {
    type: 'object',
    properties: {
      id: { type: 'string', pattern: '^[A-Z]{4}-[0-9a-f-]{36}$' }
    }
  };
}
```

SSR returns 404 if param doesn't match, instead of passing invalid input
to getData.

### 5. Use case schema endpoint (connects emkore → emroute)

Expose ApiDefinition schemas via HTTP for client-side form validation:

```
GET /schema/create-user → JSON Schema from apiDefinitionToJsonSchema()
```

Browser fetches schema, generates form fields, validates input client-side
before RPC call. Same ValidatorBuilder validates on the server. One schema,
both sides.

## What one schema declaration drives

1. SSR param validation (server)
2. Browser param validation (ComponentElement)
3. CMS widget picker (form generation from manifest)
4. CMS authoring (inline validation while configuring widgets)
5. Widget documentation (auto-generated param docs)
6. LLM tool use (schema → function calling params)
7. Use case form generation (ApiDefinition → JSON Schema → browser forms)

## Implementation

1. Add `validateAgainstSchema(data: unknown, schema: JsonSchema): ValidationResult` to `core/util/`
2. Add optional `static paramsSchema?: JsonSchema` to `Component` base class
3. Update `scanWidgets()` to extract `paramsSchema` from loaded modules
4. Add `paramsSchema` field to `WidgetManifestEntry` type
5. Wire auto-validation into `ComponentElement.connectedCallback()` (browser)
6. Wire auto-validation into widget resolution in `html.renderer.ts` (SSR)
7. Keep `validateParams()` as optional override for custom logic beyond schema

All changes are backward compatible. Components without `paramsSchema`
behave exactly as today.

## Context

This is part of a broader direction: pages and widgets default to plain JS
(not TypeScript), making browser-side CMS authoring viable. JSON Schema
replaces TypeScript generics as the runtime type contract. emkore's
ValidatorBuilder and ApiDefinition already produce JSON Schema — this extends
the pattern into emroute's component model.

---

## Resolution (2026-11-17)

- **Verdict:** Not an issue: feature proposal, out of scope as written.
- **MoSCoW:** Won't.

Declined in this form, for reasons that are about the framework rather than
about any one consumer:

- **It is specified against another product.** The proposal builds on
  emkore's `JsonSchema`, `ValidatorBuilder` and `ApiDefinition`, and section 5
  adds a `/schema/{usecase}` endpoint. emroute has zero dependencies
  (ADR-0006) and no knowledge of use cases; a router does not serve another
  library's API definitions.
- **A 50-line validator is not JSON Schema.** Shipping a partial
  implementation under that name makes the framework responsible for every
  keyword it does not support. A complete one is a dependency or a
  maintenance burden of its own.
- **The manifest step does not fit the scanner.** `scanWidgets()` derives the
  manifest from file names without loading modules. Reading a static field
  means importing every widget at scan time, in every runtime.
- **The examples predate the current model.** They export classes; widgets
  export instances.

The need behind it is real: an editor wants to know what a widget accepts.
`validateParams()` covers validation today, and a widget can already expose
any description of itself that its host agrees on. If this returns, it should
return as a small, self-contained proposal: an optional declarative
description of params that the framework carries and does not interpret.
Until someone outside the emkore stack asks, there is nothing to build.

The file can move to `issues/resolved/`.

---

## Final resolution (2026-11-24): Won't, on the real state of things

**The proposal builds on emkore APIs that no longer exist.** emkore is at
`2.0.0-rc.5`. Commit a44a56e (BREAKING) removed `ValidatorBuilder`,
`FieldDecl`, `apiDefinitionToJsonSchema`, `ApiJsonSchema` and
`llmParametersFrom`.

The current model is in `emkore/src/common/definition/`:
- A closed `Definition` union of 13 kinds, with typed constraints and prose
  descriptions on members (`definition.type.ts`).
- `validator(definition)` for runtime validation (`definition.validator.ts`).
- `jsonSchemaFrom(definition)` as a lossy output for the LLM-tool and
  form-generator boundary only (`definition.projection.ts`). JSON Schema is
  emitted, never read back.

emkore has no third-party runtime dependencies, but emroute is zero-dependency
by ADR-0006. "Compatible with emkore" would therefore mean a dependency or a
copy of about 400 lines that drifts.

**The one real consumer already works without emroute.** emkai's
`WidgetSchema { name; description; paramsSchema: JsonSchema }`
(`emkai/src/widget/widget.schema.ts:11-15`) is host-declared and "opaque to
emkai; the widget validates its own params". emkai-assistant-widget exports
`STAT_CARD_SCHEMA` next to the widget and registers it with the assistant.
That is the host-layer agreement the 2026-11-17 resolution described.

**No other consumer:**
- emkoma has no widget manifest or params reader, and no CMS picker.
- ADR-0018 (`private`) is still only Proposed.
- emkoord and hardkore-app widgets read params loosely.
- The guide's "## Parameters" sections are prose for humans.

`scanWidgets` never imports modules, so a static schema field could not reach
the manifest cheaply anyway.

Corrections to the 2026-11-17 resolution:
- "`validateParams()` covers validation today" holds only in the browser. See
  `widget-validate-params-not-run-in-ssr.issue.md`.
- `Pipeline.extractWidgetComponent` does instantiate exported classes, so
  "examples export classes; widgets export instances" was overstated. That
  doesn't change the verdict.
