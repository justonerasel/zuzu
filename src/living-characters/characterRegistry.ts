import { CompanionDefinition } from './types';

/**
 * Extensible registry of 3D intelligent companions.
 * Currently features ONE flagship miniature figurine ("Zuzu Mini").
 * Future characters can be registered here without rewriting the scene or brain.
 */
export const COMPANION_REGISTRY: CompanionDefinition[] = [
  {
    id: 'zuzu-mini',
    name: 'Zuzu Mini',
    baseScale: 21.5, // Compact miniature ~32-38px tall on phones (never oversized)
    walkSpeedPx: 54,
    runSpeedPx: 112,
    palette: {
      skin: 0xf6c7a8,
      hair: 0x2b1e2e,
      hairHighlight: 0x4c365c,
      jacket: 0x6d28d9,
      jacketTrim: 0xa78bfa,
      shirt: 0xf8fafc,
      pants: 0x1e293b,
      boots: 0xf43f5e,
      sole: 0xf8fafc,
      scarf: 0x38bdf8,
      satchel: 0xf59e0b,
      eyes: 0x312e81
    },
    favoriteActivities: [
      'explore',
      'cricket',
      'badminton',
      'plant_tree',
      'build_house',
      'gardening',
      'playful_fight',
      'jump',
      'run',
      'inspect_ui'
    ]
  }
];

export function getCompanionById(id?: string): CompanionDefinition {
  if (id) {
    const found = COMPANION_REGISTRY.find((c) => c.id === id);
    if (found) return found;
  }
  return COMPANION_REGISTRY[0];
}
