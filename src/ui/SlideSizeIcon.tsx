import type { SVGProps } from 'react';

export function SlideSizeIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth={1.75}
      viewBox="0 0 24 24"
      xmlns="http://www.w3.org/2000/svg"
      {...props}
    >
      <rect x="2" y="8" width="15" height="12" rx="1.5" />
      <path d="M2 2.5v3m0-1.5h15m0-1.5v3M19.5 8h3M21 8v12m-1.5 0h3" />
    </svg>
  );
}
