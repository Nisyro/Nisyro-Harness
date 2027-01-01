import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { SettingsGroup } from '../../../ui/SettingsGroup';
import { SettingRow } from '../../../ui/SettingRow';
import { Switch } from '../../../ui/Switch';
import { HistorySettings } from './HistorySettings';
import { ClearBrowserData } from './ClearBrowserData';
import { ImportChromeCookies } from './ImportChromeCookies';
import { ErrorText } from '../../../ui/Alert';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../../ui/Select';
import { t } from '../../../core/protocol/i18n';
import { errorMessage } from '../../../core/protocol/contract';
import { browserPreferences, type BrowserPreferences } from '../contract';
import { client } from './store';

const engines = { bing: 'Bing', google: 'Google', duckduckgo: 'DuckDuckGo', baidu: 'Baidu' };
export function BrowserSettings() {
  const cache = useQueryClient();
  const queryKey = ['browser', 'preferences'];
  const query = useQuery({
    queryKey,
    queryFn: () => client.preferences(),
    enabled: Boolean(window.nisyro),
  });
  const value = query.data ?? browserPreferences.parse({});
  const update = useMutation({
    mutationFn: (patch: Partial<BrowserPreferences>) => client.update({ ...value, ...patch }),
    onSuccess: (next) => cache.setQueryData(queryKey, next),
  });
  const disabled = !query.data || update.isPending;
  const error = query.error ?? update.error;
  function toggle(name: 'internal' | 'agent' | 'scripts' | 'downloads', id: string) {
    const label = t('browser.' + id);
    return (
      <SettingRow
        settingId={'browser-' + id}
        title={label}
        description={name === 'agent' ? undefined : t('browser.' + id + '_hint')}
      >
        <Switch
          checked={value[name]}
          label={label}
          disabled={disabled}
          onChange={(next) => update.mutate({ [name]: next })}
        />
      </SettingRow>
    );
  }
  return (
    <div className="grid gap-10">
      <SettingsGroup title={t('browser.privacy')}>
        {toggle('agent', 'agent')}
        {toggle('scripts', 'scripts')}
        {toggle('downloads', 'downloads')}
      </SettingsGroup>
      <SettingsGroup title={t('browser.navigation')}>
        {toggle('internal', 'links')}
        <SettingRow
          settingId="browser-engine"
          title={t('browser.engine')}
          description={t('browser.engine_hint')}
        >
          <Select
            value={value.engine}
            disabled={disabled}
            onValueChange={(engine) =>
              update.mutate({ engine: browserPreferences.shape.engine.parse(engine) })
            }
          >
            <SelectTrigger aria-label={t('browser.engine')}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {Object.entries(engines).map(([id, label]) => (
                <SelectItem key={id} value={id}>
                  {label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </SettingRow>
        <SettingRow
          settingId="browser-zoom"
          title={t('browser.zoom')}
          description={t('browser.zoom_hint')}
        >
          <Select
            value={String(value.zoom)}
            disabled={disabled}
            onValueChange={(next) => update.mutate({ zoom: Number(next) })}
          >
            <SelectTrigger aria-label={t('browser.zoom')}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {[0.5, 0.75, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2].map((factor) => (
                <SelectItem key={factor} value={String(factor)}>
                  {Math.round(factor * 100)}%
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </SettingRow>
      </SettingsGroup>
      <SettingsGroup title={t('browser.history_group')}>
        <HistorySettings value={value} disabled={disabled} update={update.mutate} />
      </SettingsGroup>
      <SettingsGroup title={t('browser.data_group')}>
        {window.nisyro?.platform === 'win32' && (
          <SettingRow settingId="browser-chrome-import" title={t('browser.chrome_import')}>
            <ImportChromeCookies disabled={disabled} />
          </SettingRow>
        )}
        <SettingRow settingId="browser-clear" title={t('browser.data')}>
          <ClearBrowserData disabled={disabled} />
        </SettingRow>
      </SettingsGroup>
      {error && <ErrorText>{errorMessage(error)}</ErrorText>}
    </div>
  );
}
