import { useSyncExternalStore } from 'react';
import { getLocale, subscribeLocale, t as i18nT } from '../../../core/protocol/i18n';
import english from '../../../../docs/i18n/terms.en-US.md?raw';
import chinese from '../../../../docs/terms.md?raw';
import { LegalDocument } from './LegalDoc';

export function TermsSection() {
  const locale = useSyncExternalStore(subscribeLocale, getLocale, getLocale);
  return (
    <LegalDocument
      markdown={locale === 'en-US' ? english : chinese}
      settingId="terms"
      title={i18nT('settings.terms_of_use')}
    />
  );
}
