import { GlobeAltIcon } from '@heroicons/react/24/outline';
import {
  siBaidu,
  siBilibili,
  siGithub,
  siGitlab,
  siNpm,
  siStackoverflow,
  siWikipedia,
  siX,
  siYoutube,
  siZhihu,
} from 'simple-icons';

const sites = new Map([
  ['baidu.com', siBaidu],
  ['bilibili.com', siBilibili],
  ['github.com', siGithub],
  ['gitlab.com', siGitlab],
  ['npmjs.com', siNpm],
  ['stackoverflow.com', siStackoverflow],
  ['wikipedia.org', siWikipedia],
  ['x.com', siX],
  ['youtube.com', siYoutube],
  ['zhihu.com', siZhihu],
]);

export function HistoryIcon({ url }: { url: string }) {
  const domain = URL.parse(url)?.hostname.split('.').slice(-2).join('.');
  const icon = domain && sites.get(domain);
  if (!icon) return <GlobeAltIcon aria-hidden className="size-4 shrink-0 text-ink-2" />;
  return (
    <svg aria-hidden className="size-4 shrink-0" fill="currentColor" viewBox="0 0 24 24">
      <path d={icon.path} />
    </svg>
  );
}
