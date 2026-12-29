import React from 'react';
import { MoveClassification } from '../types/tournament';

/**
 * Crisp Chess.com-style custom vector classification badges (including the new Purple "Tricky !?" badge!).
 * Zero emoji tofu — razor sharp at every DPR and OS.
 */
export const ClassificationIcon: React.FC<{
  classification: MoveClassification;
  size?: number;
  className?: string;
}> = ({ classification, size = 22, className = '' }) => {
  const s = size;

  const badgeBg: Record<MoveClassification, string> = {
    brilliant: '#1baca6',
    great: '#5c8bb0',
    best: '#81b64c',
    excellent: '#96bc4b',
    good: '#96af8b',
    book: '#a88865',
    tricky: '#8f5cc9',
    inaccuracy: '#f7c631',
    mistake: '#e58f2a',
    blunder: '#ca3431',
  };

  const glyph = () => {
    switch (classification) {
      case 'brilliant':
        return (
          <text x="12" y="16.4" textAnchor="middle" fill="#fff" fontWeight="900" fontSize="11.5" fontFamily="Inter, system-ui, sans-serif">
            !!
          </text>
        );
      case 'great':
        return (
          <text x="12" y="16.6" textAnchor="middle" fill="#fff" fontWeight="900" fontSize="13.5" fontFamily="Inter, system-ui, sans-serif">
            !
          </text>
        );
      case 'best':
        return (
          <path
            d="M12 5.4l1.95 4.05 4.45.62-3.24 3.12.78 4.43L12 15.5l-3.94 2.12.78-4.43-3.24-3.12 4.45-.62L12 5.4z"
            fill="#fff"
          />
        );
      case 'excellent':
        return (
          <path
            d="M8.5 17.5V10.5M11 10.5l1.6-4.2a1.3 1.3 0 0 1 2.4.7l-.4 3.5h2.7a1.5 1.5 0 0 1 1.45 1.85l-1 4.2a1.5 1.5 0 0 1-1.45 1.15H8.5M6.2 10.5h2.3v7H6.2a.8.8 0 0 1-.8-.8v-5.4a.8.8 0 0 1 .8-.8z"
            fill="none"
            stroke="#fff"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        );
      case 'good':
        return (
          <path
            d="M6.8 12.4l3.5 3.6 7-7.4"
            fill="none"
            stroke="#fff"
            strokeWidth="2.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        );
      case 'book':
        return (
          <g fill="#fff">
            <path d="M5.5 7.4C7.2 6.8 9.6 7 11.4 8.2v8.4c-1.8-1-4.1-1.2-5.9-.6V7.4z" />
            <path d="M18.5 7.4c-1.7-.6-4.1-.4-5.9.8v8.4c1.8-1 4.1-1.2 5.9-.6V7.4z" />
          </g>
        );
      case 'tricky':
        return (
          <g>
            {/* Chess.com new purple Tricky "!?" badge */}
            <text x="12" y="16.4" textAnchor="middle" fill="#fff" fontWeight="900" fontSize="11.4" fontFamily="Inter, system-ui, sans-serif">
              !?
            </text>
          </g>
        );
      case 'inaccuracy':
        return (
          <text x="12" y="16.4" textAnchor="middle" fill="#fff" fontWeight="900" fontSize="11.2" fontFamily="Inter, system-ui, sans-serif">
            ?!
          </text>
        );
      case 'mistake':
        return (
          <text x="12" y="16.6" textAnchor="middle" fill="#fff" fontWeight="900" fontSize="13.2" fontFamily="Inter, system-ui, sans-serif">
            ?
          </text>
        );
      case 'blunder':
        return (
          <text x="12" y="16.2" textAnchor="middle" fill="#fff" fontWeight="900" fontSize="10.8" fontFamily="Inter, system-ui, sans-serif">
            ??
          </text>
        );
    }
  };

  return (
    <svg
      width={s}
      height={s}
      viewBox="0 0 24 24"
      className={className}
      aria-label={classification}
    >
      <circle cx="12" cy="12" r="11" fill={badgeBg[classification]} />
      <circle cx="12" cy="12" r="10.4" fill="none" stroke="rgba(255,255,255,0.22)" strokeWidth="1" />
      {glyph()}
    </svg>
  );
};

/* Colorful Chess.com-style filled sidebar & card SVG icons */

export const NavPlayIcon: React.FC<{ className?: string }> = ({ className = 'w-5 h-5' }) => (
  <svg viewBox="0 0 24 24" className={className}>
    <path d="M5 17h14v2H5v-2zm2-2l1.5-5L12 12l3.5-2L17 15H7z" fill="#e9e4dc" />
    <circle cx="12" cy="6.5" r="2.5" fill="#81b64c" />
    <path d="M6 19.5c0-.8.7-1.5 1.5-1.5h9c.8 0 1.5.7 1.5 1.5V21H6v-1.5z" fill="#c79e6d" />
  </svg>
);

export const NavTrophyIcon: React.FC<{ className?: string }> = ({ className = 'w-5 h-5' }) => (
  <svg viewBox="0 0 24 24" className={className}>
    <path d="M7 4h10v6a5 5 0 0 1-10 0V4z" fill="#f5b82e" />
    <path d="M5 5h2v4a3 3 0 0 1-2-2.8V5zm12 0h2v1.2A3 3 0 0 1 17 9V5z" fill="#d99714" />
    <rect x="10.5" y="14.5" width="3" height="3.5" fill="#d99714" />
    <rect x="7" y="18" width="10" height="2.8" rx="1" fill="#f5b82e" />
  </svg>
);

export const NavBotIcon: React.FC<{ className?: string }> = ({ className = 'w-5 h-5' }) => (
  <svg viewBox="0 0 24 24" className={className}>
    <line x1="12" y1="2.5" x2="12" y2="6" stroke="#7db8e8" strokeWidth="2" strokeLinecap="round" />
    <circle cx="12" cy="2.5" r="1.5" fill="#f5b82e" />
    <rect x="4" y="6" width="16" height="13" rx="3.5" fill="#4f9cd6" />
    <rect x="6.5" y="8.5" width="11" height="7" rx="2" fill="#1d354a" />
    <circle cx="9.6" cy="12" r="1.6" fill="#7ef0ea" />
    <circle cx="14.4" cy="12" r="1.6" fill="#7ef0ea" />
    <rect x="9.5" y="16.5" width="5" height="1.2" rx="0.6" fill="#d9efff" />
  </svg>
);

export const NavReviewIcon: React.FC<{ className?: string }> = ({ className = 'w-5 h-5' }) => (
  <svg viewBox="0 0 24 24" className={className}>
    <circle cx="11.5" cy="11.5" r="8" fill="#81b64c" />
    <path d="M11.5 6l1.4 3.2 3.4.4-2.5 2.3.7 3.3-3-1.7-3 1.7.7-3.3-2.5-2.3 3.4-.4L11.5 6z" fill="#fff" />
    <circle cx="19" cy="6" r="2.2" fill="#8f5cc9" />
  </svg>
);

export const NavHostIcon: React.FC<{ className?: string }> = ({ className = 'w-5 h-5' }) => (
  <svg viewBox="0 0 24 24" className={className}>
    <path d="M12 2.5l8 3.2v5.8c0 5-3.4 8.5-8 10-4.6-1.5-8-5-8-10V5.7l8-3.2z" fill="#e58f2a" />
    <path d="M12 5.2l5.2 2.1v4.2c0 3.4-2.2 5.9-5.2 7.1V5.2z" fill="#f7b754" opacity="0.6" />
    <path d="M8.8 12.2l2.2 2.2 4.4-4.5" fill="none" stroke="#fff" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

export const NavPuzzlesIcon: React.FC<{ className?: string }> = ({ className = 'w-5 h-5' }) => (
  <svg viewBox="0 0 24 24" className={className}>
    <path d="M4 9a2 2 0 0 1 2-2h3.2a2.2 2.2 0 1 1 4.4 0H17a2 2 0 0 1 2 2v3a2.2 2.2 0 1 0 0 4.4V19a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-3a2.2 2.2 0 1 0 0-4.4V9z" fill="#e58f2a" />
  </svg>
);

export const NavFriendIcon: React.FC<{ className?: string }> = ({ className = 'w-5 h-5' }) => (
  <svg viewBox="0 0 24 24" className={className}>
    <path d="M3 12l4-4 4 3 4-3 6 4-5 6-4-3-4 3-5-6z" fill="#d9a46c" />
    <path d="M7 8l4 3 4-3" fill="none" stroke="#784f23" strokeWidth="1.6" strokeLinecap="round" />
  </svg>
);
