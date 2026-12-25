import { ActivityDefinition, CompanionActivityId } from './types';

/**
 * Declarative activity registry driving the intelligent companion planner.
 * Add new activities here to expand the companion's repertoire cleanly.
 */
export const ACTIVITY_REGISTRY: ActivityDefinition[] = [
  {
    id: 'explore',
    label: 'Exploring',
    propGroup: 'none',
    minDurationSec: 4.5,
    maxDurationSec: 7.5,
    energyDeltaPerSec: 0.04,
    needsOpenSpot: true,
    preferredTabs: ['dashboard', 'chat', 'voice', 'history', 'settings', 'updates', 'image_creator'],
    baseWeight: 1.5,
    minEnergy: 0
  },
  {
    id: 'run',
    label: 'Running',
    propGroup: 'none',
    minDurationSec: 3.0,
    maxDurationSec: 4.8,
    energyDeltaPerSec: -0.07,
    needsOpenSpot: true,
    preferredTabs: ['dashboard', 'history', 'updates'],
    baseWeight: 1.0,
    minEnergy: 0.3
  },
  {
    id: 'jump',
    label: 'Spin Jumping',
    propGroup: 'none',
    minDurationSec: 2.2,
    maxDurationSec: 3.4,
    energyDeltaPerSec: -0.06,
    needsOpenSpot: false,
    preferredTabs: ['dashboard', 'updates', 'history'],
    baseWeight: 0.9,
    minEnergy: 0.25
  },
  {
    id: 'cricket',
    label: 'Playing Cricket',
    propGroup: 'cricket',
    minDurationSec: 5.5,
    maxDurationSec: 8.0,
    energyDeltaPerSec: -0.05,
    needsOpenSpot: true,
    preferredTabs: ['dashboard', 'history'],
    baseWeight: 1.35,
    minEnergy: 0.28
  },
  {
    id: 'badminton',
    label: 'Playing Badminton',
    propGroup: 'badminton',
    minDurationSec: 5.5,
    maxDurationSec: 8.0,
    energyDeltaPerSec: -0.05,
    needsOpenSpot: true,
    preferredTabs: ['dashboard', 'history', 'updates'],
    baseWeight: 1.3,
    minEnergy: 0.28
  },
  {
    id: 'playful_fight',
    label: 'Shadow Boxing',
    propGroup: 'fight',
    minDurationSec: 4.2,
    maxDurationSec: 6.2,
    energyDeltaPerSec: -0.08,
    needsOpenSpot: true,
    preferredTabs: ['dashboard', 'updates'],
    baseWeight: 1.05,
    minEnergy: 0.35
  },
  {
    id: 'gardening',
    label: 'Gardening',
    propGroup: 'gardening',
    minDurationSec: 5.5,
    maxDurationSec: 8.0,
    energyDeltaPerSec: 0.02,
    needsOpenSpot: true,
    preferredTabs: ['dashboard', 'history', 'settings'],
    baseWeight: 1.25,
    minEnergy: 0.1
  },
  {
    id: 'plant_tree',
    label: 'Planting a Tree',
    propGroup: 'tree',
    minDurationSec: 6.5,
    maxDurationSec: 9.0,
    energyDeltaPerSec: -0.02,
    needsOpenSpot: true,
    preferredTabs: ['dashboard', 'history', 'updates'],
    baseWeight: 1.25,
    minEnergy: 0.15
  },
  {
    id: 'build_house',
    label: 'Building a House',
    propGroup: 'house',
    minDurationSec: 6.8,
    maxDurationSec: 9.5,
    energyDeltaPerSec: -0.03,
    needsOpenSpot: true,
    preferredTabs: ['dashboard', 'updates', 'settings'],
    baseWeight: 1.3,
    minEnergy: 0.18
  },
  {
    id: 'inspect_ui',
    label: 'Inspecting App UI',
    propGroup: 'none',
    minDurationSec: 3.4,
    maxDurationSec: 5.2,
    energyDeltaPerSec: 0.05,
    needsOpenSpot: false,
    preferredTabs: ['dashboard', 'chat', 'history', 'settings', 'updates', 'image_creator'],
    baseWeight: 1.2,
    minEnergy: 0
  },
  {
    id: 'wave_react',
    label: 'Waving',
    propGroup: 'none',
    minDurationSec: 2.0,
    maxDurationSec: 3.0,
    energyDeltaPerSec: 0.03,
    needsOpenSpot: false,
    preferredTabs: ['dashboard', 'chat', 'voice', 'history', 'settings', 'updates', 'image_creator'],
    baseWeight: 0, // Triggered by real app events
    minEnergy: 0
  },
  {
    id: 'rest',
    label: 'Resting',
    propGroup: 'none',
    minDurationSec: 3.5,
    maxDurationSec: 5.5,
    energyDeltaPerSec: 0.14,
    needsOpenSpot: false,
    preferredTabs: ['dashboard', 'chat', 'voice', 'history', 'settings', 'updates', 'image_creator'],
    baseWeight: 0.45,
    minEnergy: 0
  }
];

export const ACTIVITY_MAP: Record<CompanionActivityId, ActivityDefinition> = ACTIVITY_REGISTRY.reduce(
  (acc, item) => {
    acc[item.id] = item;
    return acc;
  },
  {} as Record<CompanionActivityId, ActivityDefinition>
);
