# Navigation

## Region queries in dynamic programs

For pages that replace a form, list item or dialog during an edit, use a fresh region query in each step. Set target.within to a unique selector object or a role and name object. Use a previously inspected ref only when the same node must survive. Set target.waitMs up to 15000 for a missing region or child. A zero match waits up to the deadline. Multiple matches, stale refs and invalid selectors stop the program without choosing an arbitrary control. A wait never replays an input. Use a stable identifier for the enclosing record and keep the tabId and revision from the inspected page.

```js
const inspected = await tools.nisyro({ command: 'browser_inspect', input: { limit: 1 } });
if (inspected.isError) return inspected.error;
const { tabId, revision } = inspected.data;
const within = { role: 'form', name: 'Shipping' };
return await tools.nisyro({
  command: 'browser_program',
  input: {
    tabId,
    revision,
    steps: [
      { action: 'click', target: { role: 'button', name: 'Edit', within } },
      {
        action: 'fill',
        target: { role: 'textbox', name: 'City', within, waitMs: 3000 },
        text: 'Seattle',
      },
      { action: 'form', target: { selector: 'form[aria-label="Shipping"]' } },
    ],
  },
});
```

## Follow a known same-site link during a program

For one expected navigation in the current tab, supply destination on the click. Inspect the link first. Use an exact absolute URL on the current origin including the query and fragment, plus a unique visible destination selector. Optional text checks that marker. Only use this for a known workflow. Inspect unfamiliar or cross-origin pages separately. Avoid private URL parameters. An unexpected new tab, extra navigation, different URL or missing marker stops the plan. Do not replay the click. Check browser_tabs, browser_program_status and the current page.

```js
const start = await tools.nisyro({ command: 'browser_inspect', input: { limit: 10 } });
if (start.isError) return start.error;
const { tabId, revision } = start.data;
const steps = [
  {
    action: 'click',
    target: { role: 'link', name: 'Details' },
    destination: { url: 'https://example.org/details', selector: 'main h1', text: 'Details' },
  },
  { action: 'read', target: { selector: 'main' } },
];
return await tools.nisyro({ command: 'browser_program', input: { tabId, revision, steps } });
```

The click trace records previousRevision and revision. Resolve fresh targets on each page. Resume with the latest confirmed revision from the checkpoint, the same programId and all original steps. A navigation without destination still stops the program. Use a require step before a mandatory navigation. A false when condition skips the entire click including its destination check. A click with an uncertain outcome cannot be resumed automatically.

## Continue on a link that opens a new tab

For a visible link with an explicit target of _blank, inspect the href before clicking. Include destination.newTab and the exact absolute HTTP(S) URL. Only the popup created by the current tab can be followed. A user-selected tab, an extra popup, a redirect to another URL or an unconfirmed page stops the program. Do not open the link a second time. Check browser_tabs and browser_program_status. Leave existing tabs intact.

```js
const start = await tools.nisyro({ command: 'browser_inspect', input: { limit: 20 } });
if (start.isError) return start.error;
const { tabId, revision } = start.data;
const steps = [
  {
    action: 'click',
    target: { role: 'link', name: 'Open details' },
    destination: {
      newTab: true,
      url: 'https://example.org/details',
      selector: 'h1',
      text: 'Details',
    },
  },
  { action: 'read', target: { selector: 'main' } },
];
return await tools.nisyro({ command: 'browser_program', input: { tabId, revision, steps } });
```

A confirmed click records previousTabId and the new tabId in the trace. For a change of origin the program checkpoints before any remaining steps and suppresses the final observation. Inspect the new page, check its origin against the user request and get any required authorization before resuming. Use the new tabId and revision, original steps and programId, and the exact resumeFrom. A final click with no steps left completes without an extra observation. The original page remains open.

## Return from a detail tab or follow a popup button

Use returnToOpener after a verified new-tab click to return to its original tab without closing either page. Supply a unique visible selector and optional text from the original page. The program remembers nested openers across checkpoints. It stops if the original tab was closed, reloaded or no longer contains the marker. Check browser_tabs before trying another operation. A return does not restore previous page content or undo changes.

For a button that uses a script to open a known URL, supply destination.newTab, the exact URL and destination.popupButton with the exact accessible button name. The expected URL must come from independently verified task context. Avoid guessing from button text. Only use non-submit buttons. If a popup does not appear or its address differs, inspect existing tabs before doing anything else. Cross-origin checkpoints also apply to popup buttons.

```js
const start = await tools.nisyro({ command: 'browser_inspect', input: { limit: 20 } });
if (start.isError) return start.error;
const { tabId, revision } = start.data;
return await tools.nisyro({
  command: 'browser_program',
  input: {
    tabId,
    revision,
    steps: [
      {
        action: 'click',
        target: { role: 'button', name: 'Preview order' },
        destination: {
          newTab: true,
          popupButton: 'Preview order',
          url: 'https://example.org/orders/7',
          selector: 'h1',
          text: 'Order 7',
        },
      },
      { action: 'read', target: { selector: 'main' } },
      { action: 'returnToOpener', selector: '#orders', text: 'Order 7' },
      { action: 'inspect', selector: '#orders button' },
    ],
  },
});
```
