import type { SVGProps } from 'react';

export function SlideSizeIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth={1.5}
      viewBox="0 0 24 24"
      xmlns="http://www.w3.org/2000/svg"
      {...props}
    >
      <rect x="2.25" y="6.25" width="19.5" height="11.5" rx="2" />
      <path d="M8.25 15 15.75 9" />
      <path d="M10.8 14.56 8.25 15 9.55 12.76" />
      <path d="M13.2 9.44 15.75 9 14.45 11.24" />
    </svg>
  );
}
