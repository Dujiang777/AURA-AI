import { useLayoutEffect, useState } from 'react';
import type { ViewKey } from './nav';

export interface Place {
  view: ViewKey;
  chat?: string;
  debate?: string;
  resource?: string;
}

function same(a: Place, b: Place) {
  return a.view === b.view && a.chat === b.chat && a.debate === b.debate && a.resource === b.resource;
}

// Record actual destinations so view changes made outside the sidebar are included.
export function useNavigation(place: Place, visit: (place: Place) => void) {
  const [trail, setTrail] = useState({ items: [place], index: 0 });
  const { view, chat, debate, resource } = place;
  useLayoutEffect(() => {
    const next = { view, chat, debate, resource };
    setTrail((old) => {
      if (same(old.items[old.index], next)) return old;
      const items = [...old.items.slice(0, old.index + 1), next].slice(-60);
      return { items, index: items.length - 1 };
    });
  }, [view, chat, debate, resource]);

  const go = (delta: number) => {
    const index = trail.index + delta;
    const next = trail.items[index];
    if (!next) return;
    setTrail({ items: trail.items, index });
    visit(next);
  };
  const forgetChat = (id: string) => setTrail(({ items, index }) => {
    const retained = items.filter((it) => it.chat !== id);
    const current = retained.indexOf(items[index]);
    if (current < 0) return { items: retained.concat({ view: 'recent' }), index: retained.length };
    return { items: retained, index: current };
  });
  return {
    reset: () => setTrail({items: [{view:'recent'}], index: 0}),
    back: trail.index > 0 ? () => go(-1) : undefined,
    forward: trail.index < trail.items.length - 1 ? () => go(1) : undefined,
    forgetChat,
  };
}
