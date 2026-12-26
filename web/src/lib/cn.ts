import { clsx, type ClassValue } from 'clsx';
import { extendTailwindMerge } from 'tailwind-merge';
import { CORNERS, TYPE } from '../domain/look.js';

// The merger must know our size names, or it takes text-note for a colour and drops it when a
// colour follows.
const merge = extendTailwindMerge({
  extend: {
    classGroups: {
      'font-size': [{ text: ['display', 'title', 'headline', 'label', 'caption', ...Object.keys(TYPE)] }],
      rounded: [{ rounded: Object.keys(CORNERS) }],
    },
  },
});

export const cn = (...inputs: ClassValue[]): string => merge(clsx(inputs));
