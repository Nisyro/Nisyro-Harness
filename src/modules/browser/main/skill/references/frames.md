# Frames

## Inspect structure in one frame

Use browser_frame_read with action dom, the inspected tabId, revision and frameId. Set a unique selector or a frame-local ref to narrow the tree. Use nextCursor as cursor with the same root and depth. Restart without cursor after a change. Keep the frameId with every returned ref. See the controls guide for node fields and omissions.

## Send wheel input to a custom control

Use wheel when a visible canvas, chart or custom list responds to wheel events. Use browser_scroll for ordinary scroll containers. Inspect the target first. Supply integer deltaX or deltaY in CSS pixels, positive for right or down, up to 4000 per axis. Begin with a small movement. A wheel event can zoom or change a selection. Check the result with verify or a fresh observation before sending another event. If the pointer target changes on hover, inspect again. Wheel does not bring offscreen controls into view.

Use browser_frame_act or frameAct with an inspected frameId and either ref or target. The frame and the target must both be visible. Verify a change inside the same frame.

## Select a precise range without replacing text

Read the current selection first. Supply selectText with range {value,start,end}. Use the entire editable value and UTF-16 offsets with an exclusive end. Equal offsets place a caret. For browser_act provide tabId, revision and the inspected ref. For a program step use target. In an embedded document use browser_frame_act or frameAct with its frameId and frame-local ref or target. The tool checks the value, focuses the field and verifies the selection after rendering. If the page changes the selection, inspect it before continuing. Use the same range as requireSelection on a subsequent formatting or deletion key.

## Recheck fields at click time

Use requireForm on a click when a later change could invalidate the intended submission. Supply the same array of up to 20 distinct {target, expected} entries as the fields of assertForm. The browser checks the current document before preparing the click and again after hover. A resumed click runs these checks again. Use a ref or selector with tabId and revision for browser_act, or a target for a program step. A frame click checks fields in that frame only. Use an immediate target without waitMs for each required field. Check the outcome separately with verify. A website can change state during a click or after dispatch. Inspect an uncertain write before further input.

## Find a control again after a list changes

Use browser_frame_read with action locate, frameId, tabId, revision and a selector, role or accessible name. The result includes untrusted.matches, total and nextOffset. Use hasText or hasNotText for a visible text fragment. Use has or hasNot with a child selector, role or name and optional exact text to distinguish similar identifiers. A within ref scopes the preview to one inspected region.

For browser_frame_act and frameAct use exactly one ref or target. A ref identifies one specific node. A target uses the browser_program locator format and resolves again in the bound frame at each step. Use a target for a row that can move. The example assumes you already checked the frame origin, row and buttons and intend both actions.

```js
const within = {
  selector: 'article',
  has: { selector: 'strong', text: 'North 107' },
  hasNotText: 'Archived',
};
const rows = await tools.nisyro({
  command: 'browser_frame_read',
  input: { tabId, revision, frameId, action: 'locate', ...within },
});
if (rows.isError || rows.data.untrusted.total !== 1) return rows;
const steps = ['Review', 'Save'].map((name) => ({
  action: 'frameAct',
  frameId,
  request: { action: 'click', target: { role: 'button', name, within, waitMs: 3000 } },
}));
return await tools.nisyro({ command: 'browser_program', input: { tabId, revision, steps } });
```

A missing region can be awaited. Multiple matches stop immediately. If a hover or focus changes which row matches, inspect again. A replaced document always requires a fresh frame list.

## Check fields together before a frame action

Use browser_frame_read with action assertForm or a frameRead request with that action and fields as in the programs guide. All controls must belong to the same inspected frame. For a row identified by within, use a separate target for each field. Use expected.value for an ordinary input or textarea, expected.checked for a checkbox or switch and expected.selected for the entire selection. A mismatch stops a plan before it sends the next input. Wait for any asynchronous page update first.

## Read the same row after it moves

For text and form use a target or a unique selector. For inspect use target to scope the results and selector or role to filter controls inside it. For selection and options choose either a target or a frame ref. After the page rebuilds a list, use the original identifying fields to locate the row again. The browser checks that the target still resolves to the same element after each read. A different document requires a fresh frame list.

Use assertText with a small, visible target before a dependent step. It compares the complete rendered text, collapsing whitespace and preserving case. A partial match or an incomplete read stops the program. For asynchronous changes, wait for the page outcome first. This example checks the status within the previously identified row and reads the current selection.

```js
const read = (request) => ({ action: 'frameRead', frameId, request });
const steps = [
  read({ action: 'assertText', target: { selector: '.status', within }, expected: 'Open' }),
  read({
    action: 'options',
    target: { role: 'combobox', name: 'Region', within },
    selectedOnly: true,
  }),
];
return await tools.nisyro({ command: 'browser_program', input: { tabId, revision, steps } });
```

## Cross-origin embedded pages

Use browser_frames first. When an embedded document is marked inaccessible, use browser_frame_read with action list, tabId and revision for the visible active tab. Check the returned ancestors, origin and title against the user's intended destination. With the returned frameId, call browser_frame_read with inspect, form or text. The controls, positions and refs are scoped to that frame. Use browser_frame_act with the same tabId, revision, frameId and an inspected ref or target for click, hover, fill, select, press or replaceText. For targeted keys send the ref or target, key and optional shift. For example, press DocumentEnd then WordLeft with shift:true in the same editable field. Use a selection read in this frame to check the resulting range. Before deleting or formatting, put requireSelection with the full value, start and end on the press request. A changed value or range stops the program before the key is sent. Editing commands require an ordinary editable target. See the controls guide for formatting and undo. For partial edits use browser_frame_read with action selection and a ref from that exact frame. Use the entire untrusted.value as expected, UTF-16 start and exclusive end, and nonempty text in browser_frame_act. Read the selection again to confirm the change. For rich editors check the surrounding formatting. Input requires a focused, exposed chain of frames. A nested document needs its own frameId and refs. If an operation is interrupted, inspect the original tab, list the frames again and verify the field before further input. For ordinary buttons, checkboxes and radio buttons, click uses the control's built-in activation after checking the target. Sites requiring a trusted pointer event may ignore this activation. Check the result and ask the user to take over if needed. For asynchronous changes use browser_frame_read with action wait, a selector, optional text or state and a timeout in milliseconds, then read the changed region. If it times out, verify before retrying. A frame navigation invalidates its handle even if the surrounding page did not change. List again and inspect the destination. Never send passwords, verification codes or payment details. HTTP(S) frame chains up to eight levels are supported. Every ancestor must expose the target. If truncated is true, the list is incomplete. After any ancestor reloads, refresh the list before acting. Two-dimensional translation, scaling, rotation and skew are supported. Leave hidden, perspective, three-dimensional or ambiguous frames to the user.

## Read and change a native select in a frame

Confirm the frame origin and ancestors. Use browser_frame_read with action form and a unique selector to obtain the control ref. Call options with that ref in the same frame. Follow nextOffset, and check all existing selections with selectedOnly before replacing a set. Use an exact value string or {label, group?, value?} for one choice. For a multiple select supply an array of distinct choices. Read back the selected labels and group names to distinguish duplicate values. An empty array clears the selection. Only use frame-local refs. Inspect again after any frame navigation.

```js
const steps = [
  {
    action: 'frameAct',
    frameId,
    request: {
      action: 'select',
      ref,
      value: ['oslo', 'rome'],
      verify: { condition: { selector: 'output', text: '2 cities' } },
    },
  },
  { action: 'frameRead', frameId, request: { action: 'options', ref, selectedOnly: true } },
];
return await tools.nisyro({ command: 'browser_program', input: { tabId, revision, steps } });
```

## Work inside an embedded page in a program

List embedded pages with browser_frame_read first. Verify the origin and ancestors, inspect that frame and use only its own refs. In browser_program use frameRead or frameAct with the frameId and a nested request. The program supplies the current tab and revision. Put only the frame operation and its parameters in request. Read the trace at a checkpoint before acting on unfamiliar controls.

```json
[
  {
    "action": "frameAct",
    "frameId": "0123456789abcdef0123456789abcdef",
    "request": { "action": "fill", "ref": "field-ref", "text": "Draft" }
  },
  {
    "action": "frameRead",
    "frameId": "0123456789abcdef0123456789abcdef",
    "request": { "action": "selection", "ref": "field-ref" }
  }
]
```

For a result inside the same frame use verify on click, press, check, fill, select or replaceText in browser_frame_act or inside the frameAct request. Supply condition and optional stopOn, timeout and stableMs as for browser_act. Use only page conditions here. A matching request elsewhere in a tab cannot establish the result of a frame operation. If the frame disappears after input, check browser_tabs and inspect the original tab and the new frame list. Do not submit again.

Use browser_frame_read with action probe and tests for immediate checks or outcome with labeled outcomes for a stable decision in this frame. In a frameRead program request add expect to outcome. Only the expected result lets the plan continue. For example, after inspecting the correct frame and its Update button, a frameAct request can be

```json
{
  "action": "click",
  "ref": "update-button-ref",
  "verify": {
    "condition": { "selector": "output", "text": "Updated" },
    "stopOn": [{ "label": "invalid", "condition": { "selector": "[role=alert]" } }]
  }
}
```

Use the actual frameId and ref from inspection. For a click that may navigate the frame use a single browser_frame_act and list frames again. A replaced or obscured frame stops the program. Check and select follow the original control through a short stability check. A replaced frame, renamed choice or rolled-back state can interrupt a plan before the next step. A dispatched input can have taken effect. Verify it before sending more input. Program status lists frame actions without the typed text.

## Read tables inside a frame

List embedded pages with browser_frame_read and check the origin, ancestors and title before choosing an exposed frame. Use action datasets and then action rows with the same tabId, revision and frameId. A nested document is a separate source. A CSS selector from one frame can match unrelated content in another. Keep the frame binding across every batch. After a frame changes, discard old refs and list frames again. Never use the main tab's row command for these selectors.

```js
const list = await tools.nisyro({
  command: 'browser_frame_read',
  input: { tabId, revision, action: 'list' },
});
if (list.isError || list.truncation?.truncated || list.data.untrusted.truncated) return list;
const matches = list.data.untrusted.frames.filter(
  (frame) =>
    frame.exposed &&
    frame.origin === 'https://reports.example.org' &&
    frame.title === 'Receipts' &&
    frame.ancestors.length === 0,
);
if (matches.length !== 1) return list.data;
const scope = { tabId, revision, frameId: matches[0].frameId };
const read = async (input) =>
  tools.nisyro({ command: 'browser_frame_read', input: { ...scope, ...input } });
const found = await read({ action: 'datasets', sample: 2 });
if (found.isError || found.truncation?.truncated) return found;
const { datasets, nextOffset, truncated } = found.data.untrusted;
if (
  truncated ||
  nextOffset !== null ||
  datasets.length !== 1 ||
  datasets[0].warnings.length ||
  !datasets[0].selector
)
  return found.data;
const { selector, fields } = datasets[0];
return await read({ action: 'rows', selector, fields, limit: 10 });
```

Use nextOffset on the row result to continue. For additional controls use inspect inside the same frame. A covered frame must be revealed before reading it. An offset only pages through rendered rows. For virtualized lists pass the verified frameId to browser_collect. For a same-document next button use browser_paginate with that frameId and its exact accessible name. Use selectors discovered in that frame. Verify the returned frameId and origin, the stop reason and the expected row count. Never retry a click after navigation, obstruction or an uncertain transition. List the frames again before reading a replacement document.

```js
const collected = await tools.nisyro({
  command: 'browser_collect',
  input: {
    tabId,
    revision,
    frameId,
    selector: '.entry',
    container: '.results',
    fields: { code: { selector: 'strong' }, title: { selector: 'span' } },
    key: 'code',
    limit: 50,
  },
});
if (collected.isError || collected.truncation?.truncated) return collected;
return collected.data;
```
