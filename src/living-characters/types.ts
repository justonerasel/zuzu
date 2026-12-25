import { ActiveTab } from '../types';

export type CompanionActivityId =
  | 'explore'
  | 'run'
  | 'jump'
  | 'cricket'
  | 'badminton'
  | 'playful_fight'
  | 'gardening'
  | 'plant_tree'
  | 'build_house'
  | 'inspect_ui'
  | 'wave_react'
  | 'rest';

export type CompanionPropGroupId =
  | 'none'
  | 'cricket'
  | 'badminton'
  | 'fight'
  | 'gardening'
  | 'tree'
  | 'house';

export interface CompanionPalette {
  skin: number;
  hair: number;
  hairHighlight: number;
  jacket: number;
  jacketTrim: number;
  shirt: number;
  pants: number;
  boots: number;
  sole: number;
  scarf: number;
  satchel: number;
  eyes: number;
}

export interface CompanionDefinition {
  id: string;
  name: string;
  /** Small miniature figurine scale in world pixels per model unit */
  baseScale: number;
  walkSpeedPx: number;
  runSpeedPx: number;
  palette: CompanionPalette;
  /** Preferred activities for this character (extensible for future characters) */
  favoriteActivities: CompanionActivityId[];
}

export interface ActivityDefinition {
  id: CompanionActivityId;
  label: string;
  propGroup: CompanionPropGroupId;
  /** Typical duration range in seconds */
  minDurationSec: number;
  maxDurationSec: number;
  /** Energy change per second (negative drains, positive recovers) */
  energyDeltaPerSec: number;
  /** Whether the character walks to a fresh open target before performing */
  needsOpenSpot: boolean;
  /** Tabs where this activity feels natural */
  preferredTabs: ActiveTab[];
  /** Base selection weight before context scoring */
  baseWeight: number;
  /** Minimum energy required (0..1) */
  minEnergy: number;
}

export interface UiLandmark {
  x: number;
  y: number;
  width: number;
  height: number;
  kind: 'button' | 'card' | 'nav' | 'input' | 'header';
  label: string;
}

export interface DeviceContextState {
  batteryLevel: number; // 0..1
  batteryCharging: boolean;
  batterySupported: boolean;
  isOnline: boolean;
  connectionType: string;
}

export type CompanionAppEventType =
  | 'tap'
  | 'tab_change'
  | 'input_focus'
  | 'input_blur'
  | 'online'
  | 'offline'
  | 'charging'
  | 'low_battery'
  | 'app_update_check';

export interface CompanionAppEvent {
  type: CompanionAppEventType;
  x?: number;
  y?: number;
  tab?: ActiveTab;
}

export interface CompanionSceneOptions {
  enabled: boolean;
  activeTab: ActiveTab;
  companionId?: string;
  context: DeviceContextState;
  /** Max FPS on real GPU devices (default 45 for silky 360° motion & low battery draw) */
  maxFps?: number;
}
