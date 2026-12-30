import React from 'react';
import { MoveClassification } from '../types/tournament';

/**
 * Crisp vector move classification badges for Stockfish Game Review (including Tricky !?).
 */
export const ClassificationIcon: React.FC<{
  classification: MoveClassification;
  size?: number;
  className?: string;
}> = ({ classification, size = 22, className = '' }) => {
  const badgeBg: Record<MoveClassification, string> = {
    brilliant: '#14b8a6',
    great: '#3b82f6',
    best: '#10b981',
    excellent: '#65a30d',
    good: '#64748b',
    book: '#a17a54',
    tricky: '#8b5cf6',
    inaccuracy: '#eab308',
    mistake: '#f97316',
    blunder: '#ef4444',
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
          <text x="12" y="16.4" textAnchor="middle" fill="#fff" fontWeight="900" fontSize="11.4" fontFamily="Inter, system-ui, sans-serif">
            !?
          </text>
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
    <svg width={size} height={size} viewBox="0 0 24 24" className={className} aria-label={classification}>
      <circle cx="12" cy="12" r="11" fill={badgeBg[classification]} />
      <circle cx="12" cy="12" r="10.4" fill="none" stroke="rgba(255,255,255,0.22)" strokeWidth="1" />
      {glyph()}
    </svg>
  );
};
