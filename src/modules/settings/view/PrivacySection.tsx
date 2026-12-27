import { useSyncExternalStore } from 'react';
import { getLocale, subscribeLocale, t as i18nT } from '../../../core/protocol/i18n';
import english from '../../../../docs/i18n/privacy.en-US.md?raw';
import chinese from '../../../../docs/privacy.md?raw';
import { LegalDocument } from './LegalDoc';

export function PrivacySection() {
  const locale = useSyncExternalStore(subscribeLocale, getLocale, getLocale);
  return (
    <LegalDocument
      markdown={locale === 'en-US' ? english : chinese}
      settingId="privacy"
      title={i18nT('settings.privacy_policy')}
    />
  );
}
