import React from 'react';
import teltechSymbolUrl from '../assets/teltech-symbol.png';

export interface BrandMarkProps {
  size?: 'xs' | 'sm' | 'md' | 'lg';
  variant?: 'badge' | 'plain';
  className?: string;
}

const SIZE_MAP = {
  xs: { box: 'h-5 w-5 rounded-[5px]', img: 'h-3.5 w-3.5' },
  sm: { box: 'h-6 w-6 rounded-md', img: 'h-4 w-4' },
  md: { box: 'h-7 w-7 rounded-lg', img: 'h-[18px] w-[18px]' },
  lg: { box: 'h-11 w-11 rounded-xl', img: 'h-7 w-7' },
};

/**
 * Official Teltech geometric symbol used as NavEasy's brand mark.
 * High-contrast monochrome obsidian tile with precision hairline border.
 */
export const BrandMark: React.FC<BrandMarkProps> = ({
  size = 'md',
  variant = 'badge',
  className = '',
}) => {
  const dims = SIZE_MAP[size];

  if (variant === 'plain') {
    return (
      <span className={`inline-flex shrink-0 items-center justify-center ${className}`}>
        <img
          src={teltechSymbolUrl}
          alt=""
          aria-hidden="true"
          draggable={false}
          className={`teltech-symbol-plain object-contain select-none ${dims.img}`}
        />
      </span>
    );
  }

  return (
    <span
      className={`inline-flex shrink-0 items-center justify-center border border-white/15 bg-[#0a0a0c] shadow-[inset_0_1px_0_rgba(255,255,255,0.14)] ${dims.box} ${className}`}
    >
      <img
        src={teltechSymbolUrl}
        alt=""
        aria-hidden="true"
        draggable={false}
        className={`object-contain select-none drop-shadow-[0_0_6px_rgba(255,255,255,0.2)] ${dims.img}`}
      />
    </span>
  );
};
