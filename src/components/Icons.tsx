/** Iconos SVG mínimos (trazo actual, sin dependencias externas). */
import type { ReactNode, SVGProps } from 'react';

type IconProps = SVGProps<SVGSVGElement> & { size?: number };

function Stroke({ size = 16, children, ...rest }: IconProps & { children: ReactNode }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...rest}
    >
      {children}
    </svg>
  );
}

function Fill({ size = 16, children, ...rest }: IconProps & { children: ReactNode }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" {...rest}>
      {children}
    </svg>
  );
}

export const IconPlay = (p: IconProps) => (
  <Fill {...p}>
    <path d="M8 5.2v13.6a.6.6 0 0 0 .92.5l10.5-6.8a.6.6 0 0 0 0-1L8.92 4.7A.6.6 0 0 0 8 5.2Z" />
  </Fill>
);

export const IconPause = (p: IconProps) => (
  <Fill {...p}>
    <rect x="6.5" y="5" width="4" height="14" rx="1.2" />
    <rect x="13.5" y="5" width="4" height="14" rx="1.2" />
  </Fill>
);

export const IconScissors = (p: IconProps) => (
  <Stroke {...p}>
    <circle cx="6" cy="6" r="2.6" />
    <circle cx="6" cy="18" r="2.6" />
    <path d="M20 4 8.2 15.2M14.6 14.6 20 20M8.2 8.8 10 10.6" />
  </Stroke>
);

export const IconTrash = (p: IconProps) => (
  <Stroke {...p}>
    <path d="M4 7h16M9.5 7V4.8h5V7M6.5 7l.8 12.2h9.4L17.5 7M10 11v5M14 11v5" />
  </Stroke>
);

export const IconPlus = (p: IconProps) => (
  <Stroke {...p}>
    <path d="M12 5v14M5 12h14" />
  </Stroke>
);

export const IconClose = (p: IconProps) => (
  <Stroke {...p}>
    <path d="M6 6l12 12M18 6 6 18" />
  </Stroke>
);

export const IconUpload = (p: IconProps) => (
  <Stroke {...p}>
    <path d="M12 16V4M7.5 8.5 12 4l4.5 4.5M4 16.5v2.2A1.3 1.3 0 0 0 5.3 20h13.4a1.3 1.3 0 0 0 1.3-1.3v-2.2" />
  </Stroke>
);

export const IconDownload = (p: IconProps) => (
  <Stroke {...p}>
    <path d="M12 4v12M7.5 11.5 12 16l4.5-4.5M4 16.5v2.2A1.3 1.3 0 0 0 5.3 20h13.4a1.3 1.3 0 0 0 1.3-1.3v-2.2" />
  </Stroke>
);

export const IconFilm = (p: IconProps) => (
  <Stroke {...p}>
    <rect x="3.5" y="4.5" width="17" height="15" rx="2.4" />
    <path d="M8 4.5v15M16 4.5v15M3.5 9.2H8M3.5 14.8H8M16 9.2h4.5M16 14.8h4.5" />
  </Stroke>
);

export const IconMusic = (p: IconProps) => (
  <Stroke {...p}>
    <path d="M9 17.5V6l10-2v11.5" />
    <circle cx="6.5" cy="17.5" r="2.5" />
    <circle cx="16.5" cy="15.5" r="2.5" />
  </Stroke>
);

export const IconSave = (p: IconProps) => (
  <Stroke {...p}>
    <path d="M5 4h11.2L20 7.8V18a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a1 1 0 0 1 1-1Z" />
    <path d="M8 4v5h7V4M8 20v-6h8v6" />
  </Stroke>
);

export const IconFolder = (p: IconProps) => (
  <Stroke {...p}>
    <path d="M3.5 7.5a2 2 0 0 1 2-2h4l2 2.4h7a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2V7.5Z" />
  </Stroke>
);

export const IconFilePlus = (p: IconProps) => (
  <Stroke {...p}>
    <path d="M6 3.5h7.5L19 9v10.5a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1v-15a1 1 0 0 1 1-1Z" />
    <path d="M13.5 3.5V9H19M12 12v5M9.5 14.5h5" />
  </Stroke>
);

export const IconSpeaker = (p: IconProps) => (
  <Stroke {...p}>
    <path d="M4 9.5h3.2L12 5.5v13l-4.8-4H4a1 1 0 0 1-1-1v-3a1 1 0 0 1 1-1Z" />
    <path d="M15.5 9a4.2 4.2 0 0 1 0 6M18 6.5a7.8 7.8 0 0 1 0 11" />
  </Stroke>
);

export const IconSpeakerOff = (p: IconProps) => (
  <Stroke {...p}>
    <path d="M4 9.5h3.2L12 5.5v13l-4.8-4H4a1 1 0 0 1-1-1v-3a1 1 0 0 1 1-1Z" />
    <path d="m16 9.5 5 5M21 9.5l-5 5" />
  </Stroke>
);

export const IconSplit = (p: IconProps) => (
  <Stroke {...p}>
    <path d="M12 3v6M12 15v6M9 7.5 12 9l3-1.5M9 16.5 12 15l3 1.5" />
    <rect x="8.5" y="9" width="7" height="6" rx="1.4" />
  </Stroke>
);

export const IconGrip = (p: IconProps) => (
  <Fill {...p}>
    <circle cx="9" cy="7" r="1.4" />
    <circle cx="15" cy="7" r="1.4" />
    <circle cx="9" cy="12" r="1.4" />
    <circle cx="15" cy="12" r="1.4" />
    <circle cx="9" cy="17" r="1.4" />
    <circle cx="15" cy="17" r="1.4" />
  </Fill>
);

export const IconCopy = (p: IconProps) => (
  <Stroke {...p}>
    <rect x="8.5" y="8.5" width="11.5" height="11.5" rx="2" />
    <path d="M15.5 8.5V6.2A1.7 1.7 0 0 0 13.8 4.5H6.2A1.7 1.7 0 0 0 4.5 6.2v7.6a1.7 1.7 0 0 0 1.7 1.7h2.3" />
  </Stroke>
);

export const IconRotateLeft = (p: IconProps) => (
  <Stroke {...p}>
    <path d="M4.5 8.5V4.2M4.5 8.5h4.3" />
    <path d="M4.9 8.4A8 8 0 1 1 4.3 14" />
  </Stroke>
);

export const IconRotateRight = (p: IconProps) => (
  <Stroke {...p}>
    <path d="M19.5 8.5V4.2M19.5 8.5h-4.3" />
    <path d="M19.1 8.4A8 8 0 1 0 19.7 14" />
  </Stroke>
);

export const IconFlipH = (p: IconProps) => (
  <Stroke {...p}>
    <path d="M12 3.5v17" strokeDasharray="2.2 2.4" />
    <path d="M9.5 6.5 4 17.5h5.5V6.5ZM14.5 6.5 20 17.5h-5.5V6.5Z" />
  </Stroke>
);

export const IconFlipV = (p: IconProps) => (
  <Stroke {...p}>
    <path d="M3.5 12h17" strokeDasharray="2.2 2.4" />
    <path d="M6.5 9.5 17.5 4v5.5H6.5ZM6.5 14.5 17.5 20v-5.5H6.5Z" />
  </Stroke>
);

export const IconSliders = (p: IconProps) => (
  <Stroke {...p}>
    <path d="M5 7h9M18 7h1M5 12h3M12 12h7M5 17h7M16 17h3" />
    <circle cx="16" cy="7" r="2" />
    <circle cx="10" cy="12" r="2" />
    <circle cx="14" cy="17" r="2" />
  </Stroke>
);

export const IconSettings = (p: IconProps) => (
  <Stroke {...p}>
    <circle cx="12" cy="12" r="3" />
    <path d="M12 3.5v2.2M12 18.3v2.2M4.9 6.6l1.6 1.6M17.5 15.8l1.6 1.6M3.5 12h2.2M18.3 12h2.2M4.9 17.4l1.6-1.6M17.5 8.2l1.6-1.6" />
  </Stroke>
);
