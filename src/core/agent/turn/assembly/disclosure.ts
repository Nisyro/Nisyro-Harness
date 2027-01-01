import type { ToolDefinition } from '@earendil-works/pi-coding-agent';
import {
  createDisclosureGateways,
  discloseConnectorTools,
  shouldDeferConnectorTools,
  toolDisclosurePrompt,
  type ToolDisclosure,
} from '../../../capabilities/tool-search';
import { connectorDigest } from '../../../capabilities/connector-results';
import type { ToolDisclosureWindow } from './disclosure-window';

export interface CatalogStage {
  tools: ToolDefinition[];
  commit: () => void;
  current?: () => boolean;
}

interface Input {
  tools: ToolDefinition[];
  connectors: ReadonlySet<string>;
  disabled: ReadonlySet<string>;
  disclosure: ToolDisclosure;
  model: string;
  window: number;
  enabled: boolean;
  ptc?: boolean;
  mode?: string;
  modelKey?: string;
  windowState?: ToolDisclosureWindow;
  publish: (model: string, window: number) => void;
}

function fork(live: ToolDisclosure): ToolDisclosure {
  return {
    deferred: [],
    loaded: new Set(live.loaded),
    loadedSchemas: new Map(live.loadedSchemas),
    fragments: new Map(live.fragments),
    unavailable: new Set(live.unavailable),
  };
}

function loadedDefinitions(staged: ToolDisclosure) {
  const definitions = new Map(staged.deferred.map((tool) => [tool.name, tool]));
  for (const [name, digest] of staged.loadedSchemas) {
    const current = definitions.get(name);
    if (!current || !staged.loaded.has(name) || connectorDigest(current) !== digest) {
      staged.loaded.delete(name);
      staged.loadedSchemas.delete(name);
    }
  }
  for (const name of staged.loaded) if (!staged.loadedSchemas.has(name)) staged.loaded.delete(name);
  for (const [name, fragment] of staged.fragments) {
    const current = definitions.get(name);
    if (!current || connectorDigest(current) !== fragment.digest) staged.fragments.delete(name);
  }
}

export function prepareDisclosure(input: Input): CatalogStage {
  const { tools, connectors, disabled, disclosure, model, window, enabled, windowState } = input;
  const prior = disclosure.deferred;
  const staged = fork(disclosure);
  const builtin: ToolDefinition[] = [];
  const candidates: ToolDefinition[] = [];
  for (const tool of tools) {
    if (!connectors.has(tool.name)) {
      builtin.push(tool);
      continue;
    }
    if (!disabled.has(tool.name)) candidates.push(tool);
  }
  let surface: ToolDefinition[];
  let commitWindow: (() => void) | undefined;
  if (windowState) {
    const planned = windowState.stage({
      connectors: candidates,
      modelKey: input.modelKey ?? model,
      ptc: Boolean(input.ptc),
      mode: input.mode ?? 'full',
      enabled,
      contextWindow: window,
      modelId: model,
      direct: !input.ptc,
      shouldDefer: (list) => shouldDeferConnectorTools(list, window, model, Boolean(input.ptc)),
      renderCatalog: (list) => toolDisclosurePrompt(list, !input.ptc, window, model),
    });
    commitWindow = planned.commit;
    staged.deferred = planned.deferredTools;
    staged.unavailable = new Set(planned.unavailableDeferred);
    loadedDefinitions(staged);
    const directNames = new Set([
      ...builtin.map((tool) => tool.name),
      ...planned.inlineTools.map((tool) => tool.name),
    ]);
    const gateways = planned.gateways ? createDisclosureGateways(staged, directNames) : [];
    surface = [
      ...planned.inlineTools,
      ...planned.deferredTools.map((tool) => ({ ...tool, exposure: 'deferred' as const })),
      ...gateways,
    ];
  } else {
    const directNames = new Set(builtin.map((tool) => tool.name));
    surface = discloseConnectorTools(staged, candidates, enabled, window, model, {
      ptc: input.ptc,
      directToolNames: directNames,
    });
    loadedDefinitions(staged);
  }
  let published = false;
  const current = () => !published && disclosure.deferred === prior;
  return {
    tools: [...builtin, ...surface],
    current,
    commit() {
      if (!current()) throw new Error('Obsolete connector catalog');
      commitWindow?.();
      input.publish(model, window);
      published = true;
      disclosure.deferred = staged.deferred;
      disclosure.loaded = staged.loaded;
      disclosure.loadedSchemas = staged.loadedSchemas;
      disclosure.fragments = staged.fragments;
      disclosure.unavailable = staged.unavailable;
    },
  };
}

export function disclosed(disclosure: ToolDisclosure | undefined, tool: ToolDefinition) {
  if (tool.exposure !== 'deferred') return true;
  if (!disclosure?.loaded.has(tool.name)) return false;
  const known = disclosure.loadedSchemas.get(tool.name);
  return known !== undefined && known === connectorDigest(tool);
}
